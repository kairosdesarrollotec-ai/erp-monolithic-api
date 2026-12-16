import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  RentalRepositoryPort,
  RentalRecord,
} from "../ports/rental-repository.port";
import { RentalEvidenceRepositoryPort } from "../ports/rental-evidence-repository.port";
import { WorkContextAuthorizationService } from "../../../users/application/services/work-context-authorization.service";
import { MatrixAuthorizationService } from "../../../authorization/matrix-authorization.service";
import { TransactionManagerPort } from "../../../../common/application/ports/transaction-manager.port";
import { AuditEventRepositoryPort } from "../../../audit/application/ports/audit-event-repository.port";
import { OutboxEventRepositoryPort } from "../../../outbox/application/ports/outbox-event-repository.port";
import {
  BiometricSheetRequiredError,
  BiometricVerificationRequiredError,
  IdentityVerificationRequiredError,
  NotaryEvaluationPersistenceError,
  ProhibitedVehicleNotaryExemptionError,
  ReniecRecordRequiredError,
} from "../../domain/rental-errors";
import {
  RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE,
  RENTAL_RENIEC_RECORD_EVIDENCE_ZONE,
} from "../../domain/alcohol-test-result";
import { IdentityMode } from "../../domain/notary-result";
import {
  assertStepStatusAllowed,
  STEP3_ALLOWED_STATUSES,
} from "../../domain/rental-step-reversion";
import {
  evaluateNotaryMatrix,
  NotaryEvaluationOutput,
  PROHIBITED_NOTARY_EXEMPTION_MODELS,
} from "../policies/notary-matrix-policy";
import {
  depositMultiplierFor,
  requiredGuarantee,
  RequiredGuarantee,
} from "../../domain/guarantee-requirement";
import { NotarySchedule } from "../../domain/notary-schedule";
import { NotaryScheduleService } from "../services/notary-schedule.service";
import { EvaluateNotaryCommand } from "./evaluate-notary.command";

export interface EvaluateNotaryResult {
  rental: RentalRecord;
  evaluation: NotaryEvaluationOutput & {
    /** Alquileres previos CERRADOS del cliente considerados (cliente antiguo = mas de 2). */
    previousRentalsCount: number;
    biometricVerified: boolean;
    identityMode: IdentityMode;
    vehicleThirdPathEligible: boolean;
    /** 2 si DOUBLE_DEPOSIT autorizado (o legacy v<3); 1 en el resto. */
    depositMultiplier: 1 | 2;
    /** Garantia exigida segun la tarifa de Flota y el resultado (null si el vehiculo no tiene garantia definida). */
    requiredGuarantee: RequiredGuarantee | null;
    /** Bloque F3: fecha/hora evaluada, estado del horario notarial y próxima ventana disponible. */
    requestedAttendanceAt: string;
    notaryOpen: boolean;
    notaryClosedReason: string | null;
    notaryScheduleSnapshot: string;
    nextAvailableSlotAt: string | null;
    nextAvailableSlotLabel: string | null;
    scheduleReasonCode: "HORARIO_NOTARIA_NO_COINCIDE" | null;
  };
}

/**
 * ALQ-05 / BR-ALQ-003 / BR-ALQ-004 - Evaluación Notarial y Verificación de Identidad (paso 3).
 * Modalidades (T2, 1-dic-2026):
 * - NOTARY (con notaría): exige biometricVerified === true y evidencia BIOMETRIC_SHEET (422 BIOMETRIC_SHEET_REQUIRED).
 * - RENIEC (sin notaría): prohibida en los 4 modelos de alto riesgo (422 PROHIBITED_VEHICLE_NOTARY_EXEMPTION); exige
 *   reniecVerified === true o excepción de Gerencia con motivo (403 RENIEC_EXCEPTION_FORBIDDEN / 422 IDENTITY_VERIFICATION_REQUIRED),
 *   y en ambos casos evidencia RENIEC_RECORD (422 RENIEC_RECORD_REQUIRED).
 *   En la matriz notarial, reniecVerified === true cuenta como biometría favorable para tercera vía; una excepción de Gerencia
 *   no habilita tercera vía y deriva a MANUAL_REVIEW.
 */
@Injectable()
export class EvaluateNotaryHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly evidenceRepository: RentalEvidenceRepositoryPort,
    @Optional() private readonly notaryScheduleService?: NotaryScheduleService,
  ) {}

  async execute(command: EvaluateNotaryCommand): Promise<EvaluateNotaryResult> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(
      context.organizationId,
      context.roleId,
      "RENTAL",
      "EVALUATE_NOTARY",
      { companyId: context.companyId, branchId: context.branchId },
    );

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.rentals.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException("Alquiler no encontrado.");
    }
    assertStepStatusAllowed(
      existing.status,
      STEP3_ALLOWED_STATUSES,
      "evaluar notaría en",
    );

    const vehicle = await this.rentals.findVehicleById(existing.vehicleId);
    if (!vehicle) {
      throw new NotFoundException("Vehículo del alquiler no encontrado.");
    }

    const reniecException = command.reniecExceptionReason?.trim() || undefined;
    // Transitorio mientras la web adopta identityMode: si no viene, biometricVerified: true asume NOTARY;
    // si vienen solo RENIEC o excepcion, asume RENIEC.
    const identityMode: IdentityMode =
      command.identityMode ??
      (command.biometricVerified === true
        ? "NOTARY"
        : command.reniecVerified === true || Boolean(reniecException)
          ? "RENIEC"
          : "NOTARY");

    const evidences = await this.evidenceRepository.list(existing.id, scope);

    if (identityMode === "NOTARY") {
      if (command.biometricVerified !== true) {
        throw new BiometricVerificationRequiredError();
      }
      const hasBiometricSheet = evidences.some(
        (e) => e.zone === RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE,
      );
      if (!hasBiometricSheet) {
        throw new BiometricSheetRequiredError();
      }
    } else {
      // Modalidad RENIEC (sin notaría): primero validar prohibición de los 4 modelos de alto riesgo.
      const normalizedModel = (vehicle.model || "").trim().toUpperCase();
      const isProhibited = PROHIBITED_NOTARY_EXEMPTION_MODELS.some((m) =>
        normalizedModel.includes(m),
      );
      if (isProhibited) {
        throw new ProhibitedVehicleNotaryExemptionError(vehicle.model);
      }

      if (reniecException && !command.reniecVerified) {
        const canException = await this.matrixAuth.isAllowed(
          context.organizationId,
          context.roleId,
          "RENTAL",
          "APPROVE_NOTARY_EXCEPTION",
          {
            companyId: context.companyId,
            branchId: context.branchId,
          },
        );
        if (!canException) {
          throw new ForbiddenException({
            code: "RENIEC_EXCEPTION_FORBIDDEN",
            detail: "Solo Gerencia puede exceptuar la verificacion de RENIEC.",
          });
        }
      }
      if (!command.reniecVerified && !reniecException) {
        throw new IdentityVerificationRequiredError(["RENIEC"]);
      }

      const hasReniecRecord = evidences.some(
        (e) => e.zone === RENTAL_RENIEC_RECORD_EVIDENCE_ZONE,
      );
      if (!hasReniecRecord) {
        throw new ReniecRecordRequiredError();
      }
    }

    const previousRentalsCount =
      await this.rentals.countPreviousRentalsByCustomer(
        existing.customerId,
        context.companyId,
      );
    const biometricVerified = identityMode === "NOTARY";
    // En modalidad RENIEC, reniecVerified === true cuenta como verificación biométrica/facial favorable para la tercera vía;
    // una excepción de Gerencia (app caída / revisión de antecedentes) NO habilita tercera vía (deriva a MANUAL_REVIEW).
    const effectiveBiometricForMatrix =
      identityMode === "NOTARY" ? true : command.reniecVerified === true;
    const thirdPathEligible = vehicle.thirdPathEligible === true;

    const attendanceAt = command.attendanceAt ?? new Date();
    const scheduleEval = this.notaryScheduleService
      ? await this.notaryScheduleService.evaluate(attendanceAt)
      : NotarySchedule.createDefault().evaluate(attendanceAt);

    const policy = evaluateNotaryMatrix({
      vehicleModel: vehicle.model,
      previousRentalsCount,
      biometricVerified: effectiveBiometricForMatrix,
      thirdPathEligible,
      identityMode,
      notaryOpen: scheduleEval.isOpen,
      notaryClosedReason: scheduleEval.closedReason,
      nextAvailableSlotLabel: scheduleEval.nextAvailableSlotLabel,
    });
    const scheduleReasonCode =
      policy.scheduleReasonCode ??
      (scheduleEval.isOpen ? null : "HORARIO_NOTARIA_NO_COINCIDE");
    const evaluation: EvaluateNotaryResult["evaluation"] = {
      ...policy,
      previousRentalsCount,
      biometricVerified,
      identityMode,
      vehicleThirdPathEligible: thirdPathEligible,
      depositMultiplier: depositMultiplierFor(policy.result, {
        approvedBy: null,
        policyVersion: policy.policyVersion,
      }),
      requiredGuarantee: requiredGuarantee(
        vehicle.depositMinimum,
        policy.result,
        {
          approvedBy: null,
          policyVersion: policy.policyVersion,
        },
      ),
      requestedAttendanceAt: attendanceAt.toISOString(),
      notaryOpen: scheduleEval.isOpen,
      notaryClosedReason: scheduleEval.closedReason,
      notaryScheduleSnapshot: scheduleEval.scheduleSummary,
      nextAvailableSlotAt: scheduleEval.nextAvailableSlot
        ? scheduleEval.nextAvailableSlot.toISOString()
        : null,
      nextAvailableSlotLabel: scheduleEval.nextAvailableSlotLabel,
      scheduleReasonCode,
    };

    const isReniecMode = identityMode === "RENIEC";
    const reniecVerifierName = isReniecMode
      ? command.reniecVerifierName?.trim() || null
      : null;
    const reniecResult = isReniecMode ? (command.reniecResult ?? null) : null;
    const backgroundCheckReviewed = isReniecMode
      ? (command.backgroundCheckReviewed ?? null)
      : null;
    const persistedReniecVerified = isReniecMode
      ? command.reniecVerified === true
      : null;
    const persistedReniecVerifiedBy =
      isReniecMode && command.reniecVerified ? command.firebaseUid : null;
    const persistedReniecVerifiedAt = isReniecMode ? new Date() : null;
    const persistedReniecExceptionReason = isReniecMode
      ? (reniecException ?? null)
      : null;
    const persistedReniecExceptionApprovedBy =
      isReniecMode && reniecException && !command.reniecVerified
        ? command.firebaseUid
        : null;

    let updated: RentalRecord;
    try {
      updated = await this.transactionManager.run(async (tx) => {
        await this.rentals.saveNotaryEvaluation(
          {
            rentalId: existing.id,
            policyVersion: policy.policyVersion,
            result: policy.result,
            reason: policy.reason,
            biometricVerified,
            biometricVerifiedBy: biometricVerified
              ? command.firebaseUid
              : undefined,
            previousRentalsCount,
            identityMode,
            reniecVerified: persistedReniecVerified,
            reniecVerifiedBy: persistedReniecVerifiedBy,
            reniecVerifiedAt: persistedReniecVerifiedAt,
            reniecExceptionReason: persistedReniecExceptionReason,
            reniecExceptionApprovedBy: persistedReniecExceptionApprovedBy,
            reniecVerifierName,
            reniecResult,
            backgroundCheckReviewed,
            requestedAttendanceAt: attendanceAt,
            scheduleReasonCode,
            notaryScheduleSnapshot: scheduleEval.scheduleSummary,
            nextAvailableSlotAt: scheduleEval.nextAvailableSlot,
          },
          tx,
        );

        const changes = {
          result: policy.result,
          reason: policy.reason,
          policyVersion: policy.policyVersion,
          identityMode,
          previousRentalsCount,
          biometricVerified,
          vehicleThirdPathEligible: thirdPathEligible,
          depositMultiplier: evaluation.depositMultiplier,
          requiresApproval: policy.requiresApproval,
          requestedAttendanceAt: attendanceAt.toISOString(),
          notaryOpen: scheduleEval.isOpen,
          scheduleReasonCode: scheduleReasonCode ?? undefined,
          notaryScheduleSnapshot: scheduleEval.scheduleSummary,
          nextAvailableSlotAt: scheduleEval.nextAvailableSlot
            ? scheduleEval.nextAvailableSlot.toISOString()
            : undefined,
          reniecVerified: persistedReniecVerified,
          reniecVerifiedBy: persistedReniecVerifiedBy,
          reniecExceptionReason: persistedReniecExceptionReason ?? undefined,
          reniecExceptionApprovedBy:
            persistedReniecExceptionApprovedBy ?? undefined,
          reniecVerifierName: reniecVerifierName ?? undefined,
          reniecResult: reniecResult ?? undefined,
          backgroundCheckReviewed: backgroundCheckReviewed ?? undefined,
        };

        // Con aprobacion pendiente (THIRD_PATH_ELIGIBLE / MANUAL_REVIEW) el alquiler sigue en NOTARY_EVALUATION hasta que
        // Gerencia use approve-notary-exception; la evaluacion ya quedo guardada.
        if (policy.requiresApproval) {
          await this.auditRepository.recordRentalEvent(
            {
              organizationId: context.organizationId,
              actorUserId: command.firebaseUid,
              rentalId: existing.id,
              action: "NOTARY_EVALUATED_PENDING_APPROVAL",
              changes,
            },
            tx,
          );
          return existing;
        }

        let transitioned = existing;
        if (existing.status === "NOTARY_EVALUATION") {
          transitioned = await this.rentals.transitionStatus(
            existing.id,
            scope,
            "CONTRACTING",
            command.expectedVersion,
            command.firebaseUid,
            tx,
          );
        }

        await this.auditRepository.recordRentalEvent(
          {
            organizationId: context.organizationId,
            actorUserId: command.firebaseUid,
            rentalId: existing.id,
            action: "NOTARY_EVALUATED_AUTOMATIC",
            changes: {
              ...changes,
              fromStatus: existing.status,
              toStatus: transitioned.status,
              reSaved: existing.status !== "NOTARY_EVALUATION",
            },
          },
          tx,
        );

        return transitioned;
      });
    } catch (error) {
      // 16-dic-2026: errores de base de datos al guardar la evaluacion -> respuesta clara en vez de un 500 generico.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError ||
        error instanceof Prisma.PrismaClientValidationError ||
        error instanceof Prisma.PrismaClientUnknownRequestError
      ) {
        new Logger(EvaluateNotaryHandler.name).error(
          `evaluate-notary: error de base de datos al guardar la evaluación del alquiler ${existing.id}: ${(error as Error).message}`,
        );
        throw new NotaryEvaluationPersistenceError(
          error instanceof Prisma.PrismaClientKnownRequestError
            ? error.code
            : null,
        );
      }
      throw error;
    }

    // Se devuelve el alquiler con la evaluacion recien guardada.
    const refreshed =
      (await this.rentals.findById(existing.id, scope)) ?? updated;
    return { rental: refreshed, evaluation };
  }
}
