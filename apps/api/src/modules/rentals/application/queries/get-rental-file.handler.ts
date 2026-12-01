import { ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { REQUIRED_RETURN_PHOTOS, REQUIRED_RETURN_VIDEOS } from '../../../returns/domain/return-evidence-requirements';
import {
  isNonChecklistEvidenceZone,
  RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE,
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
  roundMoney,
  summarizeCompleteness,
  toNumberOrNull,
} from '../../domain/rental-file-rules';
import type { RentalFileResponse } from '../../presentation/http/dto/rental-file.response';
import { deriveContractLifecycleStatus } from '../../presentation/http/rental.mapper';
import { REQUIRED_DELIVERY_PHOTOS, REQUIRED_DELIVERY_VIDEOS } from '../commands/complete-delivery.handler';
import { GetRentalFileQuery } from './get-rental-file.query';
import { VehiclePhotoStoragePort } from '../../../fleet/application/ports/vehicle-photo-storage.port';

export const MAX_SIGNED_LINKS_PER_FILE = 100;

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
        alcoholTestResult: true,
        companyDriverDailyRate: true,
        reservationId: true,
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
            documents: { select: { id: true, objectUrl: true } },
          },
        },
        incidents: {
          select: { id: true, type: true, severity: true, status: true, description: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
        evidence: {
          select: { type: true, zone: true, objectUrl: true, uploadedAt: true },
          orderBy: { uploadedAt: 'asc' },
        },
        rentalReturn: {
          select: {
            id: true,
            status: true,
            receivedAt: true,
            inspectedAt: true,
            closedAt: true,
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

    // Segunda ronda: cuatro consultas fijas en paralelo (evidencia de devolucion, aeropuerto, formatos, descuentos manuales).
    const [returnEvidence, airportRows, operationalRecords, manualDeductions] = await Promise.all([
      returnId
        ? this.prisma.returnEvidence.findMany({
            where: { returnId, ...scopeWhere },
            select: { type: true, zone: true, objectUrl: true },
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
            { processType: 'RENTAL', processId: rental.id },
            ...(returnId ? [{ processType: 'RETURN', processId: returnId }] : []),
          ],
        },
        select: { formatType: true, processType: true, odometerKm: true, fuelLevelLines: true, performedAt: true },
        orderBy: { performedAt: 'desc' },
      }),
      returnId
        ? this.prisma.depositManualDeduction.aggregate({
            where: { returnId, operatingCompanyId: query.companyId },
            _sum: { amount: true },
            _count: true,
          })
        : Promise.resolve(null),
    ]);

    // --- Evidencia (paso 2 y paso 3 no cuentan en las 35 fotos / 3 videos del checklist, igual que complete-delivery) --
    const checklistEvidence = rental.evidence.filter((e) => !isNonChecklistEvidenceZone(e.zone));
    const deliveryCounts = {
      photos: checklistEvidence.filter((e) => e.type === 'PHOTO').length,
      videos: checklistEvidence.filter((e) => e.type === 'VIDEO').length,
    };
    const alcoholPhoto = rental.evidence.find((e) => e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE);
    const returnChecklist = returnEvidence.filter((e) => !(e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE));
    const returnCounts = {
      photos: returnChecklist.filter((e) => e.type === 'PHOTO').length,
      videos: returnChecklist.filter((e) => e.type === 'VIDEO').length,
    };

    // --- Formatos operativos del proceso (odometro y combustible) ----------------------------------------------------
    const deliveryRecords = operationalRecords.filter((r) => r.processType === 'RENTAL');
    const returnRecords = operationalRecords.filter((r) => r.processType === 'RETURN');
    const firstNumber = (rows: Array<{ odometerKm: number | null; fuelLevelLines: number | null }>, field: 'odometerKm' | 'fuelLevelLines') =>
      rows.find((r) => r[field] !== null)?.[field] ?? null;

    // --- Montos ------------------------------------------------------------------------------------------------------
    const airportRow = airportRows.find((r) => r.targetType === 'RENTAL') ?? airportRows[0] ?? null;
    const airportServiceAmount = airportRow ? roundMoney(Number(airportRow.additionalAmount)) : null;
    const ret = rental.rentalReturn;
    const lateFee = toNumberOrNull(ret?.lateChargeAmount);
    const fuelPenalty = toNumberOrNull(ret?.fuelPenaltyAmount);
    const manualDiscountsTotal = manualDeductions && manualDeductions._count > 0 ? roundMoney(Number(manualDeductions._sum.amount ?? 0)) : null;

    const startAt = rental.startAt ?? rental.reservation?.startAt ?? rental.createdAt;
    const scheduledReturnAt = rental.expectedEndAt ?? rental.reservation?.endAt ?? startAt;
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
    const retainedAmount = depositSettlement.retainedAmount;
    const returnedAmount = depositSettlement.returnedAmount;
    const depositSettled = depositSettlement.isSettled;
    const depositRequired = rental.contract?.depositRequired !== false;

    // --- Documentos y comprobantes (crudos) --------------------------------------------------------------------------
    const urlByDocumentType = new Map<string, string>();
    for (const doc of rental.documents) {
      if (!urlByDocumentType.has(doc.documentType)) urlByDocumentType.set(doc.documentType, doc.objectUrl); // ya vienen del mas reciente
    }
    const rawDepositVoucherUrl = deposit?.paymentVoucherDocumentId
      ? (rental.documents.find((d) => d.id === deposit.paymentVoucherDocumentId)?.objectUrl ?? null)
      : null;
    const rawReservationVoucherUrl = rental.reservation?.paymentVoucherDocumentId
      ? (rental.reservation.documents.find((d) => d.id === rental.reservation!.paymentVoucherDocumentId)?.objectUrl ?? null)
      : null;
    const rawAlcoholPhotoUrl = alcoholPhoto?.objectUrl ?? null;
    const rawContractDocumentUrl = httpUrlOrNull(rental.contract?.documentRef);
    const rawDeliveryEvidenceUrls = checklistEvidence.map((e) => e.objectUrl);
    const rawReturnEvidenceUrls = returnChecklist.map((e) => e.objectUrl);

    // --- C-1: Firma de URLs de lectura con servicio de Flota y tope por lote (100) -----------------------------------
    let signedLinksCount = 0;
    let signedLinksLimited = false;

    const signUrl = async (url: string | null): Promise<string | null> => {
      if (!url) return null;
      if (!this.photoStorage) return url;
      if (signedLinksCount >= MAX_SIGNED_LINKS_PER_FILE) {
        signedLinksLimited = true;
        return url;
      }
      signedLinksCount++;
      try {
        return await this.photoStorage.generateSignedReadUrl(url);
      } catch (err) {
        this.logger.warn(`No se pudo firmar URL ${url}: ${err instanceof Error ? err.message : String(err)}`);
        return url;
      }
    };

    const signUrls = async (urls: string[]): Promise<string[]> => {
      const signed: string[] = [];
      for (const u of urls) {
        signed.push((await signUrl(u)) ?? u);
      }
      return signed;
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
        verifiedAt: null,
        verifiedBy: null,
      });
    }

    const signedAlcoholPhotoUrl = await signUrl(rawAlcoholPhotoUrl);
    const signedContractDocumentUrl = await signUrl(rawContractDocumentUrl);
    const signedReservationVoucherUrl = await signUrl(rawReservationVoucherUrl);
    const signedDepositVoucherUrl = await signUrl(rawDepositVoucherUrl);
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
        biometricVerified: rental.notaryEvaluation?.biometricVerified ?? false,
        contractSigned: rental.contract?.status === 'SIGNED',
        fromReservation: !!rental.reservationId,
        reservationVoucherPresent: !!rawReservationVoucherUrl,
        depositRequired,
        deposit: deposit
          ? {
              exists: true,
              paymentAmount: toNumberOrNull(deposit.paymentAmount),
              voucherPresent: !!rawDepositVoucherUrl,
              settled: depositSettled,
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

    return {
      id: rental.id,
      code,
      fileCode: code,
      status: rental.status,
      companyId: query.companyId,
      branchId: query.branchId,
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
      },
      plan: {
        type: rental.planCode,
        name: rentalPlanName(rental.planCode),
        dailyRate: costs.dailyRate,
        includedKmPerDay: rentalPlanIncludedKm(rental.planCode),
      },
      dates: {
        startAt: startAt.toISOString(),
        scheduledReturnAt: scheduledReturnAt.toISOString(),
        actualReturnAt: iso(ret?.receivedAt),
        daysCount: costs.daysCount,
      },
      costs: {
        dailyRate: costs.dailyRate,
        daysCount: costs.daysCount,
        rentalTotal: costs.rentalTotal,
        depositAmount: deposit ? roundMoney(Number(deposit.originalAmount)) : 0,
        companyDriverDailyRate: toNumberOrNull(rental.companyDriverDailyRate),
        airportServiceAmount,
        lateFee,
        fuelPenalty,
        manualDiscountsTotal,
        // Total final liquidado = garantía menos retenciones y multas = lo devuelto al cliente; solo existe con la garantía liquidada.
        finalTotal: depositSettled && depositRequired && returnedAmount !== null && returnedAmount !== undefined ? returnedAmount : null,
      },
      requirements: signedRequirements,
      verifications: {
        reniec: rental.notaryEvaluation?.reniecVerified
          ? {
              status: 'VERIFIED',
              reason: 'Verificado en evaluación notarial',
              verifiedAt: rental.notaryEvaluation.reniecVerifiedAt ? rental.notaryEvaluation.reniecVerifiedAt.toISOString() : null,
              verifiedBy: rental.notaryEvaluation.reniecVerifiedBy ?? null,
              identityMode: rental.notaryEvaluation.identityMode ?? null,
              verifierName: rental.notaryEvaluation.reniecVerifierName ?? null,
              result: rental.notaryEvaluation.reniecResult ?? null,
              backgroundCheckReviewed: rental.notaryEvaluation.backgroundCheckReviewed ?? null,
            }
          : rental.notaryEvaluation?.reniecExceptionReason
          ? {
              status: 'EXCEPTION',
              reason: rental.notaryEvaluation.reniecExceptionReason,
              verifiedAt: rental.notaryEvaluation.reniecVerifiedAt ? rental.notaryEvaluation.reniecVerifiedAt.toISOString() : null,
              verifiedBy: rental.notaryEvaluation.reniecExceptionApprovedBy ?? null,
              identityMode: rental.notaryEvaluation.identityMode ?? null,
              verifierName: rental.notaryEvaluation.reniecVerifierName ?? null,
              result: rental.notaryEvaluation.reniecResult ?? null,
              backgroundCheckReviewed: rental.notaryEvaluation.backgroundCheckReviewed ?? null,
            }
          : {
              status: 'NOT_APPLICABLE',
              reason:
                rental.notaryEvaluation?.identityMode === 'NOTARY'
                  ? 'Verificado con notaría'
                  : 'Pendiente de evaluación notarial',
              verifiedAt: null,
              verifiedBy: null,
              identityMode: rental.notaryEvaluation?.identityMode ?? null,
              verifierName: null,
              result: null,
              backgroundCheckReviewed: null,
            },
        mtc: { status: 'NOT_APPLICABLE', reason: 'Excluido de alcance en MVP (DEC-MVP-RENIEC-MTC-EXCL)' },
        notaryBiometric: {
          verified: rental.notaryEvaluation?.biometricVerified ?? false,
          verifiedAt: null,
          verifiedBy: rental.notaryEvaluation?.biometricVerifiedBy ?? null,
          transactionId: null,
        },
        alcoholTest: {
          performed: rental.alcoholTestResult !== null,
          result: rental.alcoholTestResult,
          testedAt: null,
          testedBy: null,
          photoUrl: signedAlcoholPhotoUrl,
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
        // El modelo actual no tiene tabla de cobros del alquiler: sin dato, no se inventa (decision 2 pendiente con Fiorella).
        rental: { amount: null, paidAt: null, paymentMethod: null, operationNumber: null, voucherUrl: null },
        deposit: {
          amount: deposit ? roundMoney(Number(deposit.originalAmount)) : null,
          depositedAmount,
          status: deposit?.status ?? null,
          paymentMethod: deposit?.paymentMethod ?? null,
          operationNumber: deposit?.paymentOperationNumber ?? null,
          voucherUrl: signedDepositVoucherUrl,
          returnedAmount,
          retainedAmount,
          settledAt: iso(deposit?.closedAt),
        },
      },
      deliveryInspection: {
        performed: delivered,
        // No existe delivery_inspected_at/by en rentals: se aproxima con la ultima evidencia subida o la salida.
        inspectedAt: iso(lastChecklistUpload ?? deliveryRecords[0]?.performedAt ?? (delivered ? startAt : null)),
        inspectedBy: null,
        formatCode: shortFormatCode(deliveryRecords[0]?.formatType),
        odometerKm: firstNumber(deliveryRecords, 'odometerKm'),
        fuelLevelLines: firstNumber(deliveryRecords, 'fuelLevelLines'),
        photoCount: rental.evidence.filter((e) => e.type === 'PHOTO').length,
        videoCount: rental.evidence.filter((e) => e.type === 'VIDEO').length,
        evidenceUrls: signedDeliveryEvidenceUrls,
      },
      returnInspection: {
        performed: !!ret && ret.inspectedAt !== null,
        inspectedAt: iso(ret?.inspectedAt),
        inspectedBy: null,
        formatCode: shortFormatCode(returnRecords[0]?.formatType),
        odometerKm: ret?.mileageAtReturn ?? firstNumber(returnRecords, 'odometerKm'),
        fuelLevelLines: firstNumber(returnRecords, 'fuelLevelLines'),
        photoCount: returnCounts.photos,
        videoCount: returnCounts.videos,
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
            closedBy: ret.status === 'CERRADA' ? (ret.updatedBy ?? null) : null,
            damagesTotal: roundMoney(ret.damages.reduce((acc, d) => acc + Number(d.estimatedAmount ?? 0), 0)),
            latenessFee: lateFee,
            fuelPenalty,
            manualDiscountsTotal,
            finalSettlementAmount: retainedAmount,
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
      reniecVerification: rental.notaryEvaluation?.reniecVerified
        ? {
            status: 'VERIFIED',
            reason: 'Verificado en evaluación notarial',
            verifiedAt: rental.notaryEvaluation.reniecVerifiedAt ? rental.notaryEvaluation.reniecVerifiedAt.toISOString() : null,
            verifiedBy: rental.notaryEvaluation.reniecVerifiedBy ?? null,
            identityMode: rental.notaryEvaluation.identityMode ?? null,
            verifierName: rental.notaryEvaluation.reniecVerifierName ?? null,
            result: rental.notaryEvaluation.reniecResult ?? null,
            backgroundCheckReviewed: rental.notaryEvaluation.backgroundCheckReviewed ?? null,
          }
        : rental.notaryEvaluation?.reniecExceptionReason
        ? {
            status: 'EXCEPTION',
            reason: rental.notaryEvaluation.reniecExceptionReason,
            verifiedAt: rental.notaryEvaluation.reniecVerifiedAt ? rental.notaryEvaluation.reniecVerifiedAt.toISOString() : null,
            verifiedBy: rental.notaryEvaluation.reniecExceptionApprovedBy ?? null,
            identityMode: rental.notaryEvaluation.identityMode ?? null,
            verifierName: rental.notaryEvaluation.reniecVerifierName ?? null,
            result: rental.notaryEvaluation.reniecResult ?? null,
            backgroundCheckReviewed: rental.notaryEvaluation.backgroundCheckReviewed ?? null,
          }
        : {
            status: 'NOT_APPLICABLE',
            reason:
              rental.notaryEvaluation?.identityMode === 'NOTARY'
                ? 'Verificado con notaría'
                : 'Pendiente de evaluación notarial',
            verifiedAt: null,
            verifiedBy: null,
            identityMode: rental.notaryEvaluation?.identityMode ?? null,
            verifierName: null,
            result: null,
            backgroundCheckReviewed: null,
          },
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
