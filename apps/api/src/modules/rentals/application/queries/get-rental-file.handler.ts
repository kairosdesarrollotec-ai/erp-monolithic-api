import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { REQUIRED_RETURN_PHOTOS, REQUIRED_RETURN_VIDEOS } from '../../../returns/domain/return-evidence-requirements';
import { resolveGuaranteeResolution } from '../../../returns/domain/return-rules';
import {
  isNonChecklistEvidenceZone,
  RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE,
  RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE,
  RENTAL_MTC_EVIDENCE_ZONE,
  RENTAL_RENIEC_RECORD_EVIDENCE_ZONE,
} from '../../domain/alcohol-test-result';
import { formatRentalCode } from '../../domain/rental-code.helper';
import { resolveNationality } from '../../domain/required-documents';
import {
  buildCompletenessItems,
  buildRequirements,
  calculateDepositSettlement,
  computeRentalCosts,
  rentalPlanIncludedKm,
  rentalPlanName,
  resolveLiquidationBreakdown,
  roundMoney,
  summarizeCompleteness,
  toNumberOrNull,
} from '../../domain/rental-file-rules';
import { resolveBillingWindow } from '../../domain/billing-window';
import { computeCompanyDriverCharge } from '../../domain/company-driver-charge';
import {
  buildRentalChargeBreakdown,
  formatBreakdownLinesSummary,
  type RentalChargeBreakdownLine,
} from '../../domain/rental-charge-breakdown';
import { isCompanyDriverVariantCode } from '../../domain/contract-variant';
import type {
  NotaryBiometricStatus,
  RentalFileOtherEvidenceItemResponse,
  RentalFileResponse,
} from '../../presentation/http/dto/rental-file.response';
import { deriveContractLifecycleStatus } from '../../presentation/http/rental.mapper';
import { REQUIRED_DELIVERY_PHOTOS, REQUIRED_DELIVERY_VIDEOS } from '../commands/complete-delivery.handler';
import { GetRentalFileQuery } from './get-rental-file.query';
import { VehiclePhotoStoragePort } from '../../../fleet/application/ports/vehicle-photo-storage.port';
import {
  isSyntheticOrTechnicalActorName,
  type ResolvedActor,
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { isGsUri } from '../../../../common/storage/gcs-url.helper';

export const MAX_SIGNED_LINKS_PER_FILE = 100;

export function deriveNotaryBiometricStatus(
  notaryEvaluation:
    | {
        identityMode?: string | null;
        result?: string | null;
        biometricVerified?: boolean | null;
      }
    | null
    | undefined,
): NotaryBiometricStatus {
  if (!notaryEvaluation) return 'PENDING';
  if (notaryEvaluation.identityMode === 'RENIEC') return 'NOT_APPLICABLE';
  if (notaryEvaluation.biometricVerified) return 'CONFORME';
  if (notaryEvaluation.identityMode === 'NOTARY') return 'NO_CONFORME';
  if (notaryEvaluation.result === 'EXEMPT') return 'NOT_APPLICABLE';
  return 'NO_CONFORME';
}

function countByZone(rows: ReadonlyArray<{ zone: string }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.zone] = (counts[row.zone] ?? 0) + 1;
  }
  return counts;
}

const OTHER_EVIDENCE_ZONE_LABELS: Record<string, string> = {
  FUEL_LEVEL: 'Nivel de combustible',
  ODOMETER: 'Odómetro',
  ALCOHOL_TEST: 'Prueba de alcoholemia',
  MTC: 'Consulta MTC',
  BIOMETRIC_SHEET: 'Hoja biométrica',
  RENIEC_RECORD: 'Constancia RENIEC',
};

function labelForOtherEvidenceZone(zone: string): string {
  return OTHER_EVIDENCE_ZONE_LABELS[zone] ?? zone;
}

const GENERIC_ACTOR_LABELS: ReadonlySet<string> = new Set(['operador', 'system', 'sistema', 'desconocido', 'unknown']);

function isGenericActorLabel(value: string | null | undefined): boolean {
  if (!value) return true;
  return GENERIC_ACTOR_LABELS.has(value.trim().toLowerCase());
}

/** Detecta un UID crudo (sin espacios, >= 20 caracteres alfanuméricos/guiones) para no mostrarlo como nombre humano. */
function looksLikeRawUid(value: string): boolean {
  return /^[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

/** Estados en los que el vehiculo ya salio (la entrega se completo). */
const DELIVERED_STATUSES: ReadonlySet<string> = new Set(['ACTIVE', 'EXTENSION_PENDING', 'RETURN_IN_PROGRESS', 'CLOSED']);

/** 'FORMATO_06_RNC' -> 'RNC'. */
function shortFormatCode(formatType: string | null | undefined): string | null {
  if (!formatType) return null;
  return formatType.replace(/^FORMATO_\d+_/, '');
}

function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}

function httpUrlOrNull(value: string | null | undefined): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

/**
 * EXP-01 / BR-EXP-001..005 - Expediente digital del alquiler (`GET /rentals/{id}/file`).
 *
 * Es una vista de LECTURA que consolida lo que el sistema ya guarda (BR-EXP-001): una lectura principal con relaciones
 * (sin N+1) y una segunda ronda en paralelo con 4 consultas fijas, sin importar cuantas fotos o documentos tenga el alquiler.
 * No firma URLs por fila (D-06): los enlaces son los `object_url` almacenados, igual que las listas de evidencia y documentos.
 *
 * Seguridad (BR-EXP-004, SC-EXP-002.03):
 *  - exige `RENTAL.VIEW_FILE` (nace denegado salvo PLATFORM_ADMIN; se otorga desde ADM-02);
 *  - el alquiler se busca SIEMPRE dentro del contexto de trabajo (organizacion + empresa + sede) del actor;
 *  - un alquiler que existe en OTRA empresa/sede responde 404 (no revela su existencia) y deja un evento de auditoria
 *    `RENTAL_FILE_ACCESS_DENIED`; igual el contexto no asignado y el permiso denegado.
 */
@Injectable()
export class GetRentalFileHandler {
  private readonly logger = new Logger(GetRentalFileHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly auditRepository: AuditEventRepositoryPort,
    @Optional() private readonly photoStorage?: VehiclePhotoStoragePort,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(query: GetRentalFileQuery): Promise<RentalFileResponse> {
    let context: Awaited<ReturnType<WorkContextAuthorizationService['authorize']>>;
    try {
      context = await this.workContext.authorize({
        firebaseUid: query.firebaseUid,
        companyId: query.companyId,
        branchId: query.branchId,
      });
    } catch (error) {
      if (error instanceof ForbiddenException) await this.auditDenied(query, null, 'CONTEXT_NOT_ASSIGNED');
      throw error;
    }

    try {
      await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'VIEW_FILE', {
        companyId: context.companyId,
        branchId: context.branchId,
      });
    } catch (error) {
      if (error instanceof ForbiddenException) await this.auditDenied(query, context.organizationId, 'MISSING_PERMISSION');
      throw error;
    }

    const rental = await this.prisma.rental.findFirst({
      where: {
        id: query.id,
        organizationId: context.organizationId,
        operatingCompanyId: query.companyId,
        branchId: query.branchId,
      },
      select: {
        id: true,
        status: true,
        planCode: true,
        startAt: true,
        expectedEndAt: true,
        createdAt: true,
        createdBy: true,
        createdByName: true,
        alcoholTestResult: true,
        companyDriverDailyRate: true,
        reservationId: true,
        // N17: días de la cotización vigente para facturar un alquiler directo aún sin fechas.
        inquiry: {
          select: {
            quotations: { orderBy: { createdAt: 'desc' }, take: 1, select: { estimatedDays: true } },
          },
        },
        validationRequiresRecheck: true,
        notaryRequiresRecheck: true,
        contractRequiresRecheck: true,
        customer: {
          select: {
            id: true,
            fullName: true,
            documentType: true,
            documentNumber: true,
            nationality: true,
            countryEntryDate: true,
            email: true,
            phone: true,
            address: true,
          },
        },
        vehicle: {
          select: {
            id: true,
            plate: true,
            brand: true,
            model: true,
            year: true,
            category: true,
            status: true,
            dailyRate: true,
            rateNormal: true,
            ratePlus: true,
            rateLibre: true,
            fuelMaxLines: true,
          },
        },
        contract: {
          select: {
            contractVariant: true,
            status: true,
            signedAt: true,
            fingerprintTaken: true,
            documentRef: true,
            depositRequired: true,
            correlativeNumber: true,
            printCount: true,
            printedAt: true,
            isVoided: true,
            voidReason: true,
            voidedAt: true,
          },
        },
        notaryEvaluation: {
          select: {
            result: true,
            identityMode: true,
            biometricVerified: true,
            biometricVerifiedBy: true,
            evaluatedAt: true,
            approvedBy: true,
            justification: true,
            requestedAttendanceAt: true,
            scheduleReasonCode: true,
            notaryScheduleSnapshot: true,
            nextAvailableSlotAt: true,
            reniecVerified: true,
            reniecVerifiedAt: true,
            reniecVerifiedBy: true,
            reniecExceptionReason: true,
            reniecExceptionApprovedBy: true,
            reniecVerifierName: true,
            reniecResult: true,
            backgroundCheckReviewed: true,
          },
        },
        deposit: {
          select: {
            originalAmount: true,
            status: true,
            closedAt: true,
            reservationCreditAmount: true,
            paymentAmount: true,
            paymentMethod: true,
            paymentOperationNumber: true,
            paymentVoucherDocumentId: true,
          },
        },
        documents: {
          select: { id: true, documentType: true, objectUrl: true },
          orderBy: { createdAt: 'desc' },
        },
        reservation: {
          select: {
            startAt: true,
            endAt: true,
            paymentAmount: true,
            paymentMethod: true,
            paymentOperationNumber: true,
            paymentValidatedAt: true,
            paymentVoucherDocumentId: true,
            documents: { select: { id: true, documentType: true, objectUrl: true } },
          },
        },
        incidents: {
          select: { id: true, type: true, severity: true, status: true, description: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
        evidence: {
          select: { type: true, zone: true, objectUrl: true, uploadedBy: true, uploadedAt: true },
          orderBy: { uploadedAt: 'asc' },
        },
        rentalReturn: {
          select: {
            id: true,
            status: true,
            customerPresent: true,
            returnIdentityMatchesHolder: true,
            responsibilitySignerIsHolder: true,
            holderNotificationSent: true,
            receivedAt: true,
            inspectedAt: true,
            inspectedBy: true,
            closedAt: true,
            closedBy: true,
            mileageAtReturn: true,
            finalSettlementAmount: true,
            lateChargeAmount: true,
            fuelPenaltyAmount: true,
            updatedBy: true,
            notes: true,
            damages: { select: { origin: true, estimatedAmount: true } },
          },
        },
      },
    });

    if (!rental) {
      // SC-EXP-002.03: existe pero en otra empresa/sede -> se deniega (403 si otra empresa) y se audita.
      const elsewhere = await this.prisma.rental.findUnique({
        where: { id: query.id },
        select: { id: true, operatingCompanyId: true },
      });
      if (elsewhere) {
        if (elsewhere.operatingCompanyId !== query.companyId) {
          await this.auditRepository.recordRentalEvent({
            organizationId: context.organizationId,
            actorUserId: query.firebaseUid,
            rentalId: query.id,
            action: 'CROSS_COMPANY_ACCESS_DENIED',
            changes: {
              targetRentalId: query.id,
              attemptedCompanyId: query.companyId,
              actualOperatingCompanyId: elsewhere.operatingCompanyId,
            },
          });
          throw new ForbiddenException('No tiene acceso a alquileres de otra empresa.');
        }
        await this.auditDenied(query, context.organizationId, 'CROSS_SCOPE');
      }
      throw new NotFoundException('Alquiler no encontrado.');
    }

    const returnId = rental.rentalReturn?.id ?? null;
    const scopeWhere = { organizationId: context.organizationId, operatingCompanyId: query.companyId };

    // Segunda ronda: consultas fijas en paralelo (evidencia de devolucion, aeropuerto, formatos, descuentos, cobros de alquiler, líneas de cargo, cargos pendientes y eventos de auditoria).
    const [returnEvidence, airportRows, operationalRecords, manualDeductions, rentalPayments, rentalAuditEvents, persistedChargeLines, persistedPendingCharges] = await Promise.all([
      returnId
        ? this.prisma.returnEvidence.findMany({
            where: { returnId, ...scopeWhere },
            select: { type: true, zone: true, objectUrl: true, uploadedBy: true },
            orderBy: { uploadedAt: 'asc' },
          })
        : Promise.resolve([]),
      this.prisma.airportServiceRequest.findMany({
        where: {
          ...scopeWhere,
          OR: [
            { targetType: 'RENTAL', targetId: rental.id },
            ...(rental.reservationId ? [{ targetType: 'RESERVATION' as const, targetId: rental.reservationId }] : []),
          ],
        },
        select: { targetType: true, additionalAmount: true },
      }),
      this.prisma.vehicleOperationalRecord.findMany({
        where: {
          ...scopeWhere,
          vehicleId: rental.vehicle.id,
          OR: [
            { processType: { in: ['RENTAL', 'ENTREGA'] }, processId: rental.id },
            ...(returnId ? [{ processType: { in: ['RETURN', 'DEVOLUCION'] }, processId: returnId }] : []),
          ],
        },
        select: { formatType: true, processType: true, odometerKm: true, fuelLevelLines: true, performedAt: true, performedBy: true },
        orderBy: { performedAt: 'desc' },
      }),
      returnId
        ? this.prisma.depositManualDeduction.aggregate({
            where: { returnId, operatingCompanyId: query.companyId },
            _sum: { amount: true },
            _count: true,
          })
        : Promise.resolve(null),
      typeof this.prisma.rentalPayment?.findMany === 'function'
        ? this.prisma.rentalPayment.findMany({
            where: { rentalId: rental.id, status: 'PAID' },
            orderBy: { registeredAt: 'desc' },
            select: {
              id: true,
              amount: true,
              currency: true,
              method: true,
              operationNumber: true,
              voucherDocumentId: true,
              breakdownLines: true,
              registeredBy: true,
              registeredAt: true,
            },
          })
        : Promise.resolve([]),
      typeof this.prisma.auditEvent?.findMany === 'function'
        ? this.prisma.auditEvent.findMany({
            where: {
              organizationId: context.organizationId,
              entityType: 'rental',
              entityId: rental.id,
              action: {
                in: [
                  'DOCUMENTS_VALIDATED',
                  'ALCOHOL_TEST_PASSED',
                  'ALCOHOL_TEST_FAILED_RENTAL_CANCELLED',
                  'DELIVERY_COMPLETED',
                  'RETURN_INSPECTION_COMPLETED',
                ],
              },
            },
            orderBy: { createdAt: 'desc' },
            select: { action: true, actorUserId: true, createdAt: true },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).rentalChargeLine?.findMany === 'function'
        ? (this.prisma as any).rentalChargeLine.findMany({
            where: { rentalId: rental.id },
            orderBy: { registeredAt: 'asc' },
          })
        : Promise.resolve([]),
      returnId && typeof (this.prisma as any).returnPendingCharge?.findMany === 'function'
        ? (this.prisma as any).returnPendingCharge.findMany({
            where: { returnId },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
    ]);

    // --- Evidencia (zonas excluidas no cuentan en las 35 fotos / 3 videos del checklist, igual que complete-delivery) --
    const checklistEvidence = rental.evidence.filter((e) => !isNonChecklistEvidenceZone(e.zone));
    const otherDeliveryEvidence = rental.evidence.filter((e) => isNonChecklistEvidenceZone(e.zone));
    const deliveryCounts = {
      photos: checklistEvidence.filter((e) => e.type === 'PHOTO').length,
      videos: checklistEvidence.filter((e) => e.type === 'VIDEO').length,
    };
    const otherDeliveryCounts = countByZone(otherDeliveryEvidence);
    const alcoholPhoto = rental.evidence.find((e) => e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE);
    const alcoholVideo = rental.evidence.find((e) => e.type === 'VIDEO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE);
    const mtcEvidence = [...rental.evidence].reverse().find((e) => e.zone === RENTAL_MTC_EVIDENCE_ZONE);
    const biometricSheetEvidence = [...rental.evidence].reverse().find((e) => e.zone === RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE);
    const reniecRecordEvidence = [...rental.evidence].reverse().find((e) => e.zone === RENTAL_RENIEC_RECORD_EVIDENCE_ZONE);

    const returnChecklist = returnEvidence.filter((e) => !isNonChecklistEvidenceZone(e.zone));
    const otherReturnEvidence = returnEvidence.filter((e) => isNonChecklistEvidenceZone(e.zone));
    const returnCounts = {
      photos: returnChecklist.filter((e) => e.type === 'PHOTO').length,
      videos: returnChecklist.filter((e) => e.type === 'VIDEO').length,
    };
    const otherReturnCounts = countByZone(otherReturnEvidence);

    // --- Formatos operativos del proceso (odometro, combustible e inspector de respaldo) -----------------------------
    const deliveryRecords = operationalRecords.filter((r) => r.processType === 'RENTAL' || r.processType === 'ENTREGA');
    const returnRecords = operationalRecords.filter((r) => r.processType === 'RETURN' || r.processType === 'DEVOLUCION');
    const deliveryRncRecords = deliveryRecords.filter((r) => r.formatType === 'FORMATO_06_RNC');
    const returnRncRecords = returnRecords.filter((r) => r.formatType === 'FORMATO_06_RNC');
    const firstNumber = (rows: Array<{ odometerKm: number | null; fuelLevelLines: number | null }>, field: 'odometerKm' | 'fuelLevelLines') =>
      rows.find((r) => r[field] !== null)?.[field] ?? null;
    const vehicleFuelMaxLines = (rental.vehicle as { fuelMaxLines?: number | null }).fuelMaxLines ?? null;
    const ret = rental.rentalReturn;

    // --- Eventos de auditoría y resolución de nombres por empresa (API-1 / A3 + Hallazgo 5) --------------------------
    const validationEvent = rentalAuditEvents.find((ev) => ev.action === 'DOCUMENTS_VALIDATED') ?? null;
    const alcoholEvent =
      rentalAuditEvents.find(
        (ev) => ev.action === 'ALCOHOL_TEST_PASSED' || ev.action === 'ALCOHOL_TEST_FAILED_RENTAL_CANCELLED',
      ) ?? null;
    const deliveryCompletedEvent = rentalAuditEvents.find((ev) => ev.action === 'DELIVERY_COMPLETED') ?? null;
    const returnInspectionEvent = rentalAuditEvents.find((ev) => ev.action === 'RETURN_INSPECTION_COMPLETED') ?? null;

    const createdById = rental.createdBy ?? null;
    const verifiedById = validationEvent?.actorUserId ?? null;
    const verifiedAt = iso(validationEvent?.createdAt);
    const reniecVerifiedById = rental.notaryEvaluation?.reniecVerified
      ? (rental.notaryEvaluation.reniecVerifiedBy ?? null)
      : rental.notaryEvaluation?.reniecExceptionReason
        ? (rental.notaryEvaluation.reniecExceptionApprovedBy ?? null)
        : null;
    const alcoholTestedById =
      alcoholEvent?.actorUserId ?? alcoholVideo?.uploadedBy ?? alcoholPhoto?.uploadedBy ?? null;
    const alcoholTestedAt = iso(
      alcoholEvent?.createdAt ?? alcoholVideo?.uploadedAt ?? alcoholPhoto?.uploadedAt ?? null,
    );
    const biometricVerifiedById = rental.notaryEvaluation?.biometricVerifiedBy ?? null;
    const notaryApprovedById = rental.notaryEvaluation?.approvedBy ?? null;

    const lastDeliveryChecklistUploader =
      [...checklistEvidence].reverse().find((e) => Boolean(e.uploadedBy))?.uploadedBy ?? null;
    const deliveryRecordActor =
      deliveryRecords.find((r) => !isGenericActorLabel(r.performedBy))?.performedBy?.trim() ?? null;
    const deliveryInspectorId =
      deliveryCompletedEvent?.actorUserId ??
      lastDeliveryChecklistUploader ??
      (deliveryRecordActor && looksLikeRawUid(deliveryRecordActor) ? deliveryRecordActor : null);

    const lastReturnChecklistUploader =
      [...returnChecklist].reverse().find((e) => Boolean(e.uploadedBy))?.uploadedBy ?? null;
    const returnRecordActor =
      returnRecords.find((r) => !isGenericActorLabel(r.performedBy))?.performedBy?.trim() ?? null;
    const returnInspectorId =
      ret?.inspectedBy ??
      returnInspectionEvent?.actorUserId ??
      lastReturnChecklistUploader ??
      (returnRecordActor && looksLikeRawUid(returnRecordActor) ? returnRecordActor : null);
    const closedById = ret?.status === 'CERRADA' ? (ret.closedBy ?? ret.updatedBy ?? null) : null;

    const uidsToResolve = [
      createdById,
      verifiedById,
      reniecVerifiedById,
      alcoholTestedById,
      biometricVerifiedById,
      notaryApprovedById,
      deliveryInspectorId,
      deliveryRecordActor,
      returnInspectorId,
      returnRecordActor,
      closedById,
    ].filter((u): u is string => Boolean(u));

    let actorMap = new Map<string, ResolvedActor>();
    if (uidsToResolve.length > 0) {
      if (this.nameResolver) {
        actorMap =
          typeof this.nameResolver.resolveActors === 'function'
            ? await this.nameResolver.resolveActors(uidsToResolve, query.companyId)
            : new Map(
                Array.from((await this.nameResolver.resolveNames(uidsToResolve, query.companyId)).entries()).map(
                  ([uid, nombre]) => [uid, { correo: nombre.includes('@') ? nombre : null, nombre }],
                ),
              );
      } else if (typeof this.prisma.employee?.findMany === 'function') {
        const emps = await this.prisma.employee.findMany({
          where: { firebaseUid: { in: Array.from(new Set(uidsToResolve)) }, operatingCompanyId: query.companyId },
          select: { firebaseUid: true, fullName: true, email: true },
        });
        for (const emp of emps) {
          if (emp.firebaseUid) {
            const correo = emp.email?.trim() || null;
            const nombre = emp.fullName?.trim() || correo || UNKNOWN_ACTOR_LABEL;
            actorMap.set(emp.firebaseUid, { correo, nombre });
          }
        }
      }
    }

    const resolveActor = (uid: string | null): ResolvedActor | null => {
      if (!uid) return null;
      return actorMap.get(uid) ?? null;
    };

    const resolveInspector = (
      uid: string | null,
      recordActor: string | null,
    ): { email: string | null; name: string | null } => {
      const fromUid = resolveActor(uid);
      if (fromUid) return { email: fromUid.correo, name: fromUid.nombre };
      if (recordActor) {
        const fromRecordUid = resolveActor(recordActor);
        if (fromRecordUid) return { email: fromRecordUid.correo, name: fromRecordUid.nombre };
        if (!looksLikeRawUid(recordActor) && !isSyntheticOrTechnicalActorName(recordActor)) {
          return {
            email: recordActor.includes('@') ? recordActor : null,
            name: recordActor,
          };
        }
      }
      return { email: null, name: null };
    };

    const createdByActor = resolveActor(createdById);
    const createdByFallbackName = !isSyntheticOrTechnicalActorName(rental.createdByName, createdById)
      ? rental.createdByName?.trim() || null
      : null;
    const createdByEmail =
      createdByActor?.correo ??
      (createdByFallbackName?.includes('@') ? createdByFallbackName : null);
    const createdByName = createdByActor?.nombre ?? createdByFallbackName ?? createdByEmail ?? null;

    const verifiedByActor = resolveActor(verifiedById);
    const verifiedByEmail = verifiedByActor?.correo ?? null;
    const verifiedByName = verifiedByActor?.nombre ?? null;

    const reniecVerifiedByActor = resolveActor(reniecVerifiedById);
    const reniecVerifiedByEmail = reniecVerifiedByActor?.correo ?? null;
    const reniecVerifiedByName = reniecVerifiedByActor?.nombre ?? null;

    const alcoholTestedByActor = resolveActor(alcoholTestedById);
    const alcoholTestedByEmail = alcoholTestedByActor?.correo ?? null;
    const alcoholTestedByName = alcoholTestedByActor?.nombre ?? null;

    const biometricVerifiedByActor = resolveActor(biometricVerifiedById);
    const biometricVerifiedByEmail = biometricVerifiedByActor?.correo ?? null;
    const biometricVerifiedByName = biometricVerifiedByActor?.nombre ?? null;

    const deliveryInspector = resolveInspector(deliveryInspectorId, deliveryRecordActor);
    const deliveryInspectorEmail = deliveryInspector.email;
    const deliveryInspectorName = deliveryInspector.name;

    const returnInspector = resolveInspector(returnInspectorId, returnRecordActor);
    const returnInspectorEmail = returnInspector.email;
    const returnInspectorName = returnInspector.name;

    const closedByActor = resolveActor(closedById);
    const closedByEmail = closedByActor?.correo ?? null;
    const closedByName = closedByActor?.nombre ?? null;
    const notaryBiometricStatus = deriveNotaryBiometricStatus(rental.notaryEvaluation);

    // --- Montos ------------------------------------------------------------------------------------------------------
    const airportRow = airportRows.find((r) => r.targetType === 'RENTAL') ?? airportRows[0] ?? null;
    const airportServiceAmount = airportRow ? roundMoney(Number(airportRow.additionalAmount)) : null;
    const lateFee = toNumberOrNull(ret?.lateChargeAmount);
    const fuelPenalty = toNumberOrNull(ret?.fuelPenaltyAmount);
    const manualDiscountsTotal = manualDeductions && manualDeductions._count > 0 ? roundMoney(Number(manualDeductions._sum.amount ?? 0)) : null;

    const billingWindow = resolveBillingWindow({
      startAt: rental.startAt,
      expectedEndAt: rental.expectedEndAt,
      reservationStartAt: rental.reservation?.startAt ?? null,
      reservationEndAt: rental.reservation?.endAt ?? null,
      estimatedDays: rental.inquiry?.quotations?.[0]?.estimatedDays ?? null,
      fallbackStartAt: rental.createdAt,
    });
    const startAt = billingWindow.startAt;
    const scheduledReturnAt = billingWindow.expectedEndAt ?? startAt;
    const costs = computeRentalCosts({
      planCode: rental.planCode,
      vehicle: rental.vehicle,
      startAt,
      expectedEndAt: scheduledReturnAt,
      airportServiceAmount,
      lateFee,
      fuelPenalty,
    });

    const deposit = rental.deposit;
    const depositSettlement = calculateDepositSettlement({
      deposit: deposit
        ? {
            originalAmount: deposit.originalAmount,
            reservationCreditAmount: deposit.reservationCreditAmount,
            paymentAmount: deposit.paymentAmount,
            status: deposit.status,
          }
        : null,
      finalSettlementAmount: ret?.finalSettlementAmount,
    });
    const depositedAmount = depositSettlement.depositedAmount;
    const depositRequired = rental.contract?.depositRequired !== false;
    const liquidation = resolveLiquidationBreakdown({
      depositRequired,
      deposit: deposit
        ? {
            originalAmount: deposit.originalAmount,
            reservationCreditAmount: deposit.reservationCreditAmount,
            paymentAmount: deposit.paymentAmount,
            status: deposit.status,
          }
        : null,
      finalSettlementAmount: ret?.finalSettlementAmount,
      returnStatus: ret?.status ?? null,
    });
    const depositSettled = liquidation.isSettled;
    const guaranteeAmount = liquidation.guaranteeAmount;
    const retainedAmount = liquidation.retainedAmount;
    const returnedAmount = liquidation.refundedAmount;
    const settledRetainedAmount = liquidation.retainedAmount;
    const settledRefundedAmount = liquidation.refundedAmount;
    const extraToCollect = liquidation.extraToCollect;

    // --- Documentos y comprobantes (crudos) --------------------------------------------------------------------------
    const urlByDocumentType = new Map<string, string>();
    for (const doc of rental.documents) {
      if (!urlByDocumentType.has(doc.documentType)) urlByDocumentType.set(doc.documentType, doc.objectUrl); // ya vienen del mas reciente
    }
    // Compatibilidad hacia atrás (A1): si el alquiler viene de una reserva anterior al copiado automático, reutilizar sus docs.
    if (rental.reservation?.documents) {
      for (const doc of rental.reservation.documents) {
        if (!urlByDocumentType.has(doc.documentType)) urlByDocumentType.set(doc.documentType, doc.objectUrl);
      }
    }
    const rawDepositVoucherUrl = deposit?.paymentVoucherDocumentId
      ? (rental.documents.find((d) => d.id === deposit.paymentVoucherDocumentId)?.objectUrl ?? null)
      : null;
    const rawReservationVoucherUrl = rental.reservation?.paymentVoucherDocumentId
      ? (rental.reservation.documents.find((d) => d.id === rental.reservation!.paymentVoucherDocumentId)?.objectUrl ?? null)
      : null;
    const latestRentPayment = rentalPayments[0] ?? null;
    const totalRentPaid =
      rentalPayments.length > 0 ? roundMoney(rentalPayments.reduce((acc, p) => acc + Number(p.amount), 0)) : null;
    const rawRentVoucherUrl = latestRentPayment?.voucherDocumentId
      ? (rental.documents.find((d) => d.id === latestRentPayment.voucherDocumentId)?.objectUrl ?? null)
      : null;

    const rawAlcoholPhotoUrl = alcoholPhoto?.objectUrl ?? null;
    const rawAlcoholVideoUrl = alcoholVideo?.objectUrl ?? null;
    const rawMtcDocumentUrl = mtcEvidence?.objectUrl ?? null;
    const rawBiometricSheetUrl = biometricSheetEvidence?.objectUrl ?? null;
    const rawReniecRecordUrl = reniecRecordEvidence?.objectUrl ?? null;
    const rawContractDocumentUrl = httpUrlOrNull(rental.contract?.documentRef);
    const rawDeliveryEvidenceUrls = checklistEvidence.map((e) => e.objectUrl);
    const rawReturnEvidenceUrls = returnChecklist.map((e) => e.objectUrl);

    // --- C-1: Firma de URLs de lectura con servicio de Flota y tope por lote (100) -----------------------------------
    let signedLinksCount = 0;
    let signedLinksLimited = false;
    const signedUrlCache = new Map<string, string | null>();

    const signUrl = async (url: string | null): Promise<string | null> => {
      if (!url) return null;
      if (signedUrlCache.has(url)) {
        return signedUrlCache.get(url) ?? null;
      }
      if (!this.photoStorage) {
        const resolved = isGsUri(url) ? null : url;
        signedUrlCache.set(url, resolved);
        return resolved;
      }
      if (signedLinksCount >= MAX_SIGNED_LINKS_PER_FILE) {
        signedLinksLimited = true;
        const resolved = isGsUri(url) ? null : url;
        signedUrlCache.set(url, resolved);
        return resolved;
      }
      signedLinksCount++;
      try {
        const signed = await this.photoStorage.generateSignedReadUrl(url);
        const resolved = isGsUri(signed) ? null : signed;
        signedUrlCache.set(url, resolved);
        return resolved;
      } catch (err) {
        this.logger.warn(`No se pudo firmar URL ${isGsUri(url) ? '[gs-uri-oculta]' : url}: ${err instanceof Error ? err.message : String(err)}`);
        const resolved = isGsUri(url) ? null : url;
        signedUrlCache.set(url, resolved);
        return resolved;
      }
    };

    const signUrls = async (urls: string[]): Promise<string[]> => {
      const signed: string[] = [];
      for (const u of urls) {
        const resolved = await signUrl(u);
        if (resolved) signed.push(resolved);
      }
      return signed;
    };

    const signOtherEvidence = async (
      rows: ReadonlyArray<{ zone: string; type: string; objectUrl: string }>,
    ): Promise<RentalFileOtherEvidenceItemResponse[]> => {
      const items: RentalFileOtherEvidenceItemResponse[] = [];
      for (const row of rows) {
        const label = labelForOtherEvidenceZone(row.zone);
        items.push({
          zone: row.zone,
          type: row.type,
          label,
          etiqueta: label,
          url: await signUrl(row.objectUrl),
        });
      }
      return items;
    };

    const latestUrlForZone = (
      items: ReadonlyArray<RentalFileOtherEvidenceItemResponse>,
      zone: string,
    ): string | null => {
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].zone === zone && items[i].url) return items[i].url;
      }
      return null;
    };

    const nationality = resolveNationality(rental.customer.nationality, rental.customer.documentType);
    const requirements = buildRequirements({
      nationality,
      hasEntryDate: !!rental.customer.countryEntryDate,
      urlByDocumentType,
    });

    const signedRequirements = [];
    for (const req of requirements) {
      signedRequirements.push({
        code: req.code,
        label: req.label,
        status: req.status,
        documentUrl: await signUrl(req.documentUrl),
        verifiedAt: req.status === 'PRESENT' ? verifiedAt : null,
        verifiedBy: req.status === 'PRESENT' ? verifiedByName : null,
        verifiedByEmail: req.status === 'PRESENT' ? verifiedByEmail : null,
        verifiedByName: req.status === 'PRESENT' ? verifiedByName : null,
      });
    }

    const signedAlcoholPhotoUrl = await signUrl(rawAlcoholPhotoUrl);
    const signedAlcoholVideoUrl = await signUrl(rawAlcoholVideoUrl);
    const signedMtcDocumentUrl = await signUrl(rawMtcDocumentUrl);
    const signedBiometricSheetUrl = await signUrl(rawBiometricSheetUrl);
    const signedReniecRecordUrl = await signUrl(rawReniecRecordUrl);
    const signedContractDocumentUrl = await signUrl(rawContractDocumentUrl);
    const signedReservationVoucherUrl = await signUrl(rawReservationVoucherUrl);
    const signedRentVoucherUrl = await signUrl(rawRentVoucherUrl);
    const signedDepositVoucherUrl = await signUrl(rawDepositVoucherUrl);
    const signedReturnActUrl = await signUrl(urlByDocumentType.get('DEPOSIT_RETURN_ACT') ?? null);
    const signedReturnVoucherUrl = await signUrl(urlByDocumentType.get('DEPOSIT_RETURN_VOUCHER') ?? null);
    const signedDisclaimerActUrl = await signUrl(urlByDocumentType.get('DISCLAIMER_ACT') ?? null);
    const signedDeliveryOtherEvidence = await signOtherEvidence(otherDeliveryEvidence);
    const signedReturnOtherEvidence = await signOtherEvidence(otherReturnEvidence);
    const signedDeliveryEvidenceUrls = await signUrls(rawDeliveryEvidenceUrls);
    const signedReturnEvidenceUrls = await signUrls(rawReturnEvidenceUrls);

    if (signedLinksLimited) {
      this.logger.warn(
        `Expediente ${rental.id}: se superó el tope de ${MAX_SIGNED_LINKS_PER_FILE} enlaces firmados por lote. Enlaces excedentes devueltos sin firmar.`,
      );
    }

    const openIncidentsCount = rental.incidents.filter((i) => i.status === 'ABIERTA').length;
    const completeness = summarizeCompleteness(
      buildCompletenessItems({
        rentalStatus: rental.status,
        requirements,
        alcoholTestResult: rental.alcoholTestResult,
        notaryResult: rental.notaryEvaluation?.result ?? null,
        notaryIdentityMode: rental.notaryEvaluation?.identityMode ?? null,
        biometricVerified: rental.notaryEvaluation?.biometricVerified ?? false,
        contractSigned: rental.contract?.status === 'SIGNED',
        fromReservation: !!rental.reservationId,
        reservationVoucherPresent: !!rawReservationVoucherUrl,
        rentPayment:
          latestRentPayment && totalRentPaid !== null
            ? {
                paid: true,
                amount: totalRentPaid,
                method: latestRentPayment.method,
                voucherPresent: !!rawRentVoucherUrl,
              }
            : null,
        depositRequired,
        deposit: deposit
          ? {
              exists: true,
              paymentAmount: toNumberOrNull(deposit.paymentAmount),
              voucherPresent: !!rawDepositVoucherUrl,
              settled: depositSettled,
              returnActPresent: urlByDocumentType.has('DEPOSIT_RETURN_ACT'),
              returnVoucherPresent: urlByDocumentType.has('DEPOSIT_RETURN_VOUCHER'),
            }
          : null,
        delivery: deliveryCounts,
        deliveryRequired: { photos: REQUIRED_DELIVERY_PHOTOS, videos: REQUIRED_DELIVERY_VIDEOS },
        returnInfo: ret ? { ...returnCounts, inspected: ret.inspectedAt !== null, closed: ret.status === 'CERRADA' } : null,
        returnRequired: { photos: REQUIRED_RETURN_PHOTOS, videos: REQUIRED_RETURN_VIDEOS },
        openIncidentsCount,
      }),
    );

    const code = formatRentalCode(rental.id);
    const delivered = DELIVERED_STATUSES.has(rental.status);
    const lastChecklistUpload = checklistEvidence.length > 0 ? checklistEvidence[checklistEvidence.length - 1].uploadedAt : null;

    // H-P1b (10-dic-2026): línea detallada de servicio de conductor y desglose unificado del alquiler.
    const isCompanyDriver =
      !depositRequired || isCompanyDriverVariantCode(rental.contract?.contractVariant);
    const driverLineRow = (persistedChargeLines as Array<{
      concept: string;
      dailyRate: unknown;
      days: number;
      subtotal: unknown;
      registeredBy?: string | null;
      registeredAt?: Date | null;
    }>).find((l) => l.concept === 'SERVICIO_CONDUCTOR') ?? null;
    const computedDriverCharge = isCompanyDriver
      ? computeCompanyDriverCharge({
          dailyRate: process.env.COMPANY_DRIVER_DAILY_RATE,
          currency: process.env.COMPANY_DRIVER_DAILY_RATE_CURRENCY,
          manualDailyRate:
            rental.companyDriverDailyRate != null ? Number(rental.companyDriverDailyRate).toFixed(2) : null,
          startAt,
          expectedEndAt: scheduledReturnAt,
        })
      : null;
    // C1 Ronda 4 + C4 (11-dic-2026): usa línea persistida > 0, recupera línea con subtotal=0 o breakdownLines
    // del pago en alquileres nuevos, y solo omite conductor en alquileres antiguos previos a H-P1b (p. ej. CASA-000009).
    const rentalAlreadyFormalized =
      Boolean(latestRentPayment) ||
      rental.status === 'PENDING_DELIVERY' ||
      rental.status === 'ACTIVE' ||
      rental.status === 'CLOSED';
    const paymentDriverLine =
      latestRentPayment && Array.isArray(latestRentPayment.breakdownLines)
        ? (latestRentPayment.breakdownLines as unknown as RentalChargeBreakdownLine[]).find(
            (l) => l.concepto === 'SERVICIO_CONDUCTOR' && Number(l.subtotal) > 0,
          ) ?? null
        : null;
    const companyDriverLineForBreakdown =
      driverLineRow && Number(driverLineRow.subtotal) > 0
        ? {
            dailyRate: roundMoney(Number(driverLineRow.dailyRate)),
            days: driverLineRow.days,
            subtotal: roundMoney(Number(driverLineRow.subtotal)),
            registeredBy: driverLineRow.registeredBy ?? null,
            registeredAt: driverLineRow.registeredAt ? driverLineRow.registeredAt.toISOString() : null,
          }
        : driverLineRow && computedDriverCharge?.configured && Number(computedDriverCharge.total) > 0
          ? {
              dailyRate: roundMoney(Number(computedDriverCharge.dailyRate)),
              days: computedDriverCharge.days,
              subtotal: roundMoney(Number(computedDriverCharge.total)),
              registeredBy: driverLineRow.registeredBy ?? null,
              registeredAt: driverLineRow.registeredAt ? driverLineRow.registeredAt.toISOString() : null,
            }
          : paymentDriverLine
            ? {
                dailyRate: roundMoney(Number(paymentDriverLine.dailyRate ?? computedDriverCharge?.dailyRate ?? 0)),
                days: Number(paymentDriverLine.days ?? computedDriverCharge?.days ?? 1),
                subtotal: roundMoney(Number(paymentDriverLine.subtotal)),
                registeredBy: paymentDriverLine.registeredBy ?? null,
                registeredAt: paymentDriverLine.registeredAt ?? null,
              }
            : !rentalAlreadyFormalized && computedDriverCharge?.configured && Number(computedDriverCharge.total) > 0
              ? {
                  dailyRate: roundMoney(Number(computedDriverCharge.dailyRate)),
                  days: computedDriverCharge.days,
                  subtotal: roundMoney(Number(computedDriverCharge.total)),
                }
              : null;
    const reservationCreditAppliedToRent =
      !depositRequired && rental.reservation?.paymentValidatedAt && rental.reservation.paymentAmount != null
        ? Math.min(
            roundMoney(Number(rental.reservation.paymentAmount)),
            roundMoney(costs.rentalTotal + (companyDriverLineForBreakdown?.subtotal ?? 0)),
          )
        : 0;
    const chargeBreakdown = buildRentalChargeBreakdown({
      currency: 'PEN',
      rentalDailyRate: costs.dailyRate,
      days: costs.daysCount,
      rentalSubtotal: costs.rentalTotal,
      companyDriver: companyDriverLineForBreakdown,
      reservationCreditApplied: reservationCreditAppliedToRent,
    });

    const paymentLines: RentalChargeBreakdownLine[] =
      latestRentPayment && Array.isArray(latestRentPayment.breakdownLines)
        ? (latestRentPayment.breakdownLines as unknown as RentalChargeBreakdownLine[])
        : chargeBreakdown.lines;
    const paymentSummaryText =
      latestRentPayment && totalRentPaid !== null
        ? formatBreakdownLinesSummary(paymentLines, totalRentPaid, latestRentPayment.currency)
        : chargeBreakdown.summaryText;

    // H-D2 y H-D5 (10-dic-2026): cargos pendientes a cobrar aparte (sin garantía o excedente que supera la garantía).
    const pendingCharges = (persistedPendingCharges as Array<{
      id: string;
      concept: string;
      description: string;
      amount: unknown;
      currency: string;
      status: string;
    }>).map((c) => ({
      id: c.id,
      concepto: c.concept,
      descripcion: c.description,
      monto: roundMoney(Number(c.amount)),
      moneda: c.currency,
      estado: c.status,
    }));
    const pendingChargesTotal = roundMoney(pendingCharges.reduce((acc, c) => acc + c.monto, 0));
    const effectiveExtraToCollect =
      pendingChargesTotal > 0 || (extraToCollect ?? 0) > 0
        ? roundMoney(Math.max(extraToCollect ?? 0, pendingChargesTotal))
        : extraToCollect;
    const saldoPendienteCobro = {
      monto: roundMoney(pendingChargesTotal > 0 ? pendingChargesTotal : (extraToCollect ?? 0)),
      moneda: 'PEN',
    };
    const resolucionGarantia = resolveGuaranteeResolution({
      depositRequired,
      guaranteeAmount,
      refundedAmount: settledRefundedAmount,
      depositStatus: deposit?.status ?? null,
    });

    // H-D3 (10-dic-2026): devolución entregada por tercero sin notificación formal registrada al titular.
    const returnedByThirdParty =
      Boolean(ret) &&
      (ret!.customerPresent === false ||
        ret!.returnIdentityMatchesHolder === false ||
        ret!.responsibilitySignerIsHolder === false);
    const notificacionTitularPendiente = returnedByThirdParty && ret!.holderNotificationSent !== true;

    const rentPaymentSummary =
      latestRentPayment && totalRentPaid !== null
        ? {
            amount: totalRentPaid,
            currency: latestRentPayment.currency,
            method: latestRentPayment.method,
            paidAt: latestRentPayment.registeredAt.toISOString(),
            operationNumber: latestRentPayment.operationNumber ?? null,
            voucherEvidenceId: latestRentPayment.voucherDocumentId ?? null,
            voucherUrl: signedRentVoucherUrl,
            lines: paymentLines,
            summaryText: paymentSummaryText,
          }
        : null;

    const reniecBlock = rental.notaryEvaluation?.reniecVerified
      ? {
          status: 'VERIFIED',
          reason: 'Verificado en evaluación notarial',
          verifiedAt: rental.notaryEvaluation.reniecVerifiedAt ? rental.notaryEvaluation.reniecVerifiedAt.toISOString() : null,
          verifiedBy:
            reniecVerifiedByName ??
            (reniecVerifiedById && !looksLikeRawUid(reniecVerifiedById) ? reniecVerifiedById : null),
          verifiedById: reniecVerifiedById,
          verifiedByEmail: reniecVerifiedByEmail,
          verifiedByName: reniecVerifiedByName,
          identityMode: rental.notaryEvaluation.identityMode ?? null,
          verifierName: rental.notaryEvaluation.reniecVerifierName ?? null,
          result: rental.notaryEvaluation.reniecResult ?? null,
          backgroundCheckReviewed: rental.notaryEvaluation.backgroundCheckReviewed ?? null,
          documentUrl: signedReniecRecordUrl,
        }
      : rental.notaryEvaluation?.reniecExceptionReason
      ? {
          status: 'EXCEPTION',
          reason: rental.notaryEvaluation.reniecExceptionReason,
          verifiedAt: rental.notaryEvaluation.reniecVerifiedAt ? rental.notaryEvaluation.reniecVerifiedAt.toISOString() : null,
          verifiedBy:
            reniecVerifiedByName ??
            (reniecVerifiedById && !looksLikeRawUid(reniecVerifiedById) ? reniecVerifiedById : null),
          verifiedById: reniecVerifiedById,
          verifiedByEmail: reniecVerifiedByEmail,
          verifiedByName: reniecVerifiedByName,
          identityMode: rental.notaryEvaluation.identityMode ?? null,
          verifierName: rental.notaryEvaluation.reniecVerifierName ?? null,
          result: rental.notaryEvaluation.reniecResult ?? null,
          backgroundCheckReviewed: rental.notaryEvaluation.backgroundCheckReviewed ?? null,
          documentUrl: signedReniecRecordUrl,
        }
      : {
          status: 'NOT_APPLICABLE',
          reason:
            rental.notaryEvaluation?.identityMode === 'NOTARY'
              ? 'Verificado con notaría'
              : 'Pendiente de evaluación notarial',
          verifiedAt: null,
          verifiedBy: null,
          verifiedById: null,
          verifiedByEmail: null,
          verifiedByName: null,
          identityMode: rental.notaryEvaluation?.identityMode ?? null,
          verifierName: null,
          result: null,
          backgroundCheckReviewed: null,
          documentUrl: signedReniecRecordUrl,
        };

    return {
      id: rental.id,
      code,
      fileCode: code,
      status: rental.status,
      companyId: query.companyId,
      branchId: query.branchId,
      createdBy: createdById,
      createdByEmail,
      createdByName,
      verifiedAt,
      verifiedById,
      verifiedByEmail,
      verifiedByName,
      reniecVerifiedById,
      reniecVerifiedByEmail,
      reniecVerifiedByName,
      alcoholTestedAt,
      alcoholTestedById,
      alcoholTestedByEmail,
      alcoholTestedByName,
      notaryBiometricStatus,
      rentPayment: rentPaymentSummary,
      checklistPhotoCount: deliveryCounts.photos,
      checklistVideoCount: deliveryCounts.videos,
      otherEvidenceCount: otherDeliveryCounts,
      client: {
        id: rental.customer.id,
        name: rental.customer.fullName,
        documentType: rental.customer.documentType,
        documentNumber: rental.customer.documentNumber,
        phone: rental.customer.phone,
        email: rental.customer.email,
        address: rental.customer.address,
        nationality,
      },
      vehicle: {
        id: rental.vehicle.id,
        plate: rental.vehicle.plate,
        brand: rental.vehicle.brand,
        model: rental.vehicle.model,
        year: rental.vehicle.year,
        category: rental.vehicle.category,
        status: rental.vehicle.status,
        fuelMaxLines: vehicleFuelMaxLines,
      },
      fuelMaxLines: vehicleFuelMaxLines,
      plan: {
        type: rental.planCode,
        name: rentalPlanName(rental.planCode),
        dailyRate: costs.dailyRate,
        includedKmPerDay: rentalPlanIncludedKm(rental.planCode),
      },
      dates: {
        startAt: startAt.toISOString(),
        scheduledReturnAt: scheduledReturnAt.toISOString(),
        // 2026-12-04 (DECIDIDO): «Devolución real» = fecha y hora de la recepción física del vehículo (receivedAt);
        // usa inspectedAt solo si un registro legado carece de receivedAt. «Fecha de cierre» queda aparte en closedAt.
        actualReturnAt: iso(ret?.receivedAt ?? ret?.inspectedAt),
        closedAt: iso(ret?.closedAt),
        daysCount: costs.daysCount,
      },
      costs: {
        dailyRate: costs.dailyRate,
        daysCount: costs.daysCount,
        rentalTotal: costs.rentalTotal,
        depositAmount: deposit ? roundMoney(Number(deposit.originalAmount)) : 0,
        companyDriverDailyRate: toNumberOrNull(rental.companyDriverDailyRate),
        companyDriverTotal: companyDriverLineForBreakdown ? companyDriverLineForBreakdown.subtotal : null,
        chargeLines: chargeBreakdown.lines,
        chargeBreakdownSummary: chargeBreakdown.summaryText,
        airportServiceAmount,
        lateFee,
        fuelPenalty,
        manualDiscountsTotal,
        // Total final liquidado = garantía menos retenciones y multas = lo devuelto al cliente; solo existe con la garantía liquidada.
        finalTotal: depositSettled && depositRequired && returnedAmount !== null && returnedAmount !== undefined ? returnedAmount : null,
        guaranteeAmount,
        retainedAmount: settledRetainedAmount,
        refundedAmount: settledRefundedAmount,
        extraToCollect,
      },
      requirements: signedRequirements,
      verifications: {
        reniec: reniecBlock,
        mtc: mtcEvidence
          ? {
              status: 'PRESENT',
              reason: 'Constancia de consulta MTC adjunta',
              documentUrl: signedMtcDocumentUrl,
            }
          : {
              status: 'NOT_APPLICABLE',
              reason: 'Excluido de alcance en MVP (DEC-MVP-RENIEC-MTC-EXCL)',
              documentUrl: null,
            },
        notaryBiometric: {
          status: notaryBiometricStatus,
          verified: rental.notaryEvaluation?.biometricVerified ?? false,
          verifiedAt:
            notaryBiometricStatus === 'CONFORME' || notaryBiometricStatus === 'NO_CONFORME'
              ? iso(rental.notaryEvaluation?.evaluatedAt)
              : null,
          verifiedBy: biometricVerifiedByName,
          verifiedById: biometricVerifiedById,
          verifiedByEmail: biometricVerifiedByEmail,
          verifiedByName: biometricVerifiedByName,
          transactionId: null,
          documentUrl: signedBiometricSheetUrl,
          result: rental.notaryEvaluation?.result ?? null,
          approvedById: notaryApprovedById,
          approvedByEmail: notaryApprovedById ? (actorMap.get(notaryApprovedById)?.correo ?? null) : null,
          approvedByName: notaryApprovedById ? (actorMap.get(notaryApprovedById)?.nombre ?? null) : null,
          justification: rental.notaryEvaluation?.justification ?? null,
          requestedAttendanceAt: iso(rental.notaryEvaluation?.requestedAttendanceAt),
          scheduleReasonCode: rental.notaryEvaluation?.scheduleReasonCode ?? null,
          notaryScheduleSnapshot: rental.notaryEvaluation?.notaryScheduleSnapshot ?? null,
          nextAvailableSlotAt: iso(rental.notaryEvaluation?.nextAvailableSlotAt),
        },
        alcoholTest: {
          performed: rental.alcoholTestResult !== null,
          result: rental.alcoholTestResult,
          testedAt: alcoholTestedAt,
          testedBy: alcoholTestedByName,
          testedById: alcoholTestedById,
          testedByEmail: alcoholTestedByEmail,
          testedByName: alcoholTestedByName,
          photoUrl: signedAlcoholPhotoUrl,
          videoUrl: signedAlcoholVideoUrl,
          notes: null,
        },
      },
      contract: {
        type: rental.contract?.contractVariant ?? null,
        notaryName: null,
        signedAt: iso(rental.contract?.signedAt),
        signedBy: null,
        signatureConfirmed: rental.contract ? rental.contract.status === 'SIGNED' : null,
        fingerprintTaken: rental.contract ? rental.contract.fingerprintTaken : null,
        documentUrl: signedContractDocumentUrl,
        contractNumber: rental.contract?.correlativeNumber ?? null,
        contractStatus: deriveContractLifecycleStatus(rental.contract),
        contractVoidedAt: iso(rental.contract?.voidedAt),
        contractVoidReason: rental.contract?.voidReason ?? null,
        contractPrintCount: rental.contract?.printCount ?? 0,
        contractLastPrintedAt: iso(rental.contract?.printedAt),
      },
      payments: {
        reservation: {
          amount: toNumberOrNull(rental.reservation?.paymentAmount),
          paidAt: iso(rental.reservation?.paymentValidatedAt),
          operationNumber: rental.reservation?.paymentOperationNumber ?? null,
          voucherUrl: signedReservationVoucherUrl,
        },
        rental: rentPaymentSummary
          ? {
              amount: rentPaymentSummary.amount,
              paidAt: rentPaymentSummary.paidAt,
              paymentMethod: rentPaymentSummary.method,
              operationNumber: rentPaymentSummary.operationNumber,
              voucherUrl: rentPaymentSummary.voucherUrl,
              lines: rentPaymentSummary.lines,
              summaryText: rentPaymentSummary.summaryText,
            }
          : {
              amount: null,
              paidAt: null,
              paymentMethod: null,
              operationNumber: null,
              voucherUrl: null,
              lines: chargeBreakdown.lines,
              summaryText: chargeBreakdown.summaryText,
            },
        ...(pendingCharges.length > 0 ? { pendingCharges } : {}),
        deposit: {
          amount: deposit ? roundMoney(Number(deposit.originalAmount)) : null,
          depositedAmount,
          reservationCreditAmount: deposit ? roundMoney(Number(deposit.reservationCreditAmount ?? 0)) : null,
          amountCollected: deposit ? roundMoney(Number(deposit.paymentAmount ?? 0)) : null,
          guaranteeAmount,
          status: deposit?.status ?? null,
          paymentMethod: deposit?.paymentMethod ?? null,
          operationNumber: deposit?.paymentOperationNumber ?? null,
          voucherUrl: signedDepositVoucherUrl,
          returnActUrl: signedReturnActUrl,
          returnVoucherUrl: signedReturnVoucherUrl,
          disclaimerActUrl: signedDisclaimerActUrl,
          returnedAmount,
          refundedAmount: settledRefundedAmount,
          retainedAmount,
          extraToCollect: effectiveExtraToCollect,
          settledAt: iso(deposit?.closedAt),
        },
      },
      deliveryInspection: {
        performed: delivered,
        // No existe delivery_inspected_at/by en rentals: se aproxima con la ultima evidencia subida o la salida.
        inspectedAt: iso(lastChecklistUpload ?? deliveryRecords[0]?.performedAt ?? (delivered ? startAt : null)),
        inspectedBy: deliveryInspectorName,
        inspectedById: deliveryInspectorId,
        inspectedByEmail: deliveryInspectorEmail,
        inspectedByName: deliveryInspectorName,
        formatCode: shortFormatCode(deliveryRecords[0]?.formatType),
        odometerKm: firstNumber(deliveryRncRecords, 'odometerKm') ?? firstNumber(deliveryRecords, 'odometerKm'),
        fuelLevelLines: firstNumber(deliveryRncRecords, 'fuelLevelLines') ?? firstNumber(deliveryRecords, 'fuelLevelLines'),
        fuelMaxLines: vehicleFuelMaxLines,
        photoCount: rental.evidence.filter((e) => e.type === 'PHOTO').length,
        videoCount: rental.evidence.filter((e) => e.type === 'VIDEO').length,
        checklistPhotoCount: deliveryCounts.photos,
        checklistVideoCount: deliveryCounts.videos,
        otherEvidenceCount: otherDeliveryCounts,
        otherEvidenceTotal: otherDeliveryEvidence.length,
        otherEvidence: signedDeliveryOtherEvidence,
        fuelPhotoUrl: latestUrlForZone(signedDeliveryOtherEvidence, 'FUEL_LEVEL'),
        odometerPhotoUrl: latestUrlForZone(signedDeliveryOtherEvidence, 'ODOMETER'),
        evidenceUrls: signedDeliveryEvidenceUrls,
      },
      returnInspection: {
        performed: !!ret && ret.inspectedAt !== null,
        inspectedAt: iso(ret?.inspectedAt),
        inspectedBy: ret && (ret.inspectedAt !== null || returnChecklist.length > 0 || returnRecords.length > 0) ? returnInspectorName : null,
        inspectedById: ret && (ret.inspectedAt !== null || returnChecklist.length > 0 || returnRecords.length > 0) ? returnInspectorId : null,
        inspectedByEmail: ret && (ret.inspectedAt !== null || returnChecklist.length > 0 || returnRecords.length > 0) ? returnInspectorEmail : null,
        inspectedByName: ret && (ret.inspectedAt !== null || returnChecklist.length > 0 || returnRecords.length > 0) ? returnInspectorName : null,
        formatCode: shortFormatCode(returnRecords[0]?.formatType),
        // 2026-12-04 (O-31): única fuente de verdad para combustible y odómetro en devolución = RNC (Formato 06),
        // nunca el dato deprecado de Recepción (mileageAtReturn / fuelLevelAtReturn).
        odometerKm: firstNumber(returnRncRecords, 'odometerKm') ?? firstNumber(returnRecords, 'odometerKm'),
        fuelLevelLines: firstNumber(returnRncRecords, 'fuelLevelLines') ?? firstNumber(returnRecords, 'fuelLevelLines'),
        fuelMaxLines: vehicleFuelMaxLines,
        photoCount: returnCounts.photos,
        videoCount: returnCounts.videos,
        checklistPhotoCount: returnCounts.photos,
        checklistVideoCount: returnCounts.videos,
        otherEvidenceCount: otherReturnCounts,
        otherEvidenceTotal: otherReturnEvidence.length,
        otherEvidence: signedReturnOtherEvidence,
        fuelPhotoUrl: latestUrlForZone(signedReturnOtherEvidence, 'FUEL_LEVEL'),
        odometerPhotoUrl: latestUrlForZone(signedReturnOtherEvidence, 'ODOMETER'),
        evidenceUrls: signedReturnEvidenceUrls,
      },
      incidents: rental.incidents.map((i) => ({
        id: i.id,
        type: i.type,
        severity: i.severity,
        status: i.status,
        description: i.description,
        createdAt: i.createdAt.toISOString(),
      })),
      returnClosure: ret
        ? {
            closed: ret.status === 'CERRADA',
            closedAt: iso(ret.closedAt),
            closedBy: closedByName ?? (closedById && !looksLikeRawUid(closedById) ? closedById : null),
            closedById,
            closedByEmail,
            closedByName,
            damagesTotal: roundMoney(ret.damages.reduce((acc, d) => acc + Number(d.estimatedAmount ?? 0), 0)),
            latenessFee: lateFee,
            fuelPenalty,
            manualDiscountsTotal,
            finalSettlementAmount: retainedAmount,
            guaranteeAmount,
            retainedAmount: settledRetainedAmount,
            refundedAmount: settledRefundedAmount,
            extraToCollect: effectiveExtraToCollect,
            retenidoDeGarantia: !depositRequired ? 0 : settledRetainedAmount,
            cargosAparte: pendingCharges,
            saldoPendienteCobro,
            resolucionGarantia,
            notificacionTitularPendiente,
            notes: ret.notes,
          }
        : null,
      completeness,
      revalidationRequired: {
        validation: rental.validationRequiresRecheck ?? false,
        notary: rental.notaryRequiresRecheck ?? false,
        contract: rental.contractRequiresRecheck ?? false,
      },
      videoCounts: {
        alcoholTest: rental.evidence.filter((e) => e.type === 'VIDEO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE).length,
        bodyworkAndCabin: rental.evidence.filter((e) => e.type === 'VIDEO' && !isNonChecklistEvidenceZone(e.zone)).length,
        totalVideos: rental.evidence.filter((e) => e.type === 'VIDEO').length,
      },
      reniecVerification: reniecBlock,
      contractNumber: rental.contract?.correlativeNumber ?? null,
      contractStatus: deriveContractLifecycleStatus(rental.contract),
      contractVoidedAt: iso(rental.contract?.voidedAt),
      contractVoidReason: rental.contract?.voidReason ?? null,
      contractPrintCount: rental.contract?.printCount ?? 0,
      contractLastPrintedAt: iso(rental.contract?.printedAt),
      ...(signedLinksLimited ? { signedLinksLimited: true } : {}),
    };
  }

  /**
   * Deja rastro del intento denegado (SC-EXP-002.03). Es "mejor esfuerzo": un fallo al auditar no debe cambiar la respuesta
   * (403/404) ni exponer un error interno al actor. Sin contexto valido se usa la organizacion de su primera asignacion activa.
   */
  private async auditDenied(
    query: GetRentalFileQuery,
    organizationId: string | null,
    reason: 'CONTEXT_NOT_ASSIGNED' | 'MISSING_PERMISSION' | 'CROSS_SCOPE',
  ): Promise<void> {
    try {
      let orgId = organizationId;
      if (!orgId) {
        const assignment = await this.prisma.userCompanyAssignment.findFirst({
          where: { firebaseUid: query.firebaseUid, active: true },
          select: { organizationId: true },
        });
        orgId = assignment?.organizationId ?? null;
      }
      if (!orgId) return;
      await this.auditRepository.recordRentalEvent({
        organizationId: orgId,
        actorUserId: query.firebaseUid,
        rentalId: query.id,
        action: 'RENTAL_FILE_ACCESS_DENIED',
        changes: { reason, requestedCompanyId: query.companyId, requestedBranchId: query.branchId },
      });
    } catch (error) {
      this.logger.warn(`No se pudo auditar el acceso denegado al expediente ${query.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
