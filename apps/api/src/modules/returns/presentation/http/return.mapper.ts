import type { RecordZoneMarksResult } from '../../application/commands/record-zone-marks.handler';
import { captureToResponse } from '../../../../common/domain/evidence-capture';
import type { ReturnZoneMarksResponse } from './dto/return.response';
import {
  resolveActorFields,
  type ResolvedActor,
  UNKNOWN_ACTOR_LABEL,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import {
  ImmobilizationChargeRecord,
  ReturnDamageRecord,
  ReturnEvidenceRecord,
  ReturnRecord,
  ReturnReminderRecord,
} from '../../application/ports/return-repository.port';
import type { ReminderInboxItem } from '../../application/ports/return-reminder-repository.port';
import type { ReturnAlertItem } from '../../application/queries/list-return-alerts.handler';
import type { ImmobilizationAlert, ReturnAlerts, WarrantyReleaseAlert } from '../../domain/return-alerts';
import { CosmeticTariffItem } from '../../domain/cosmetic-damage-rate';
import { CustomerRiskStatus } from '../../domain/customer-risk-status';
import {
  isResponsibilityDocumentRequired,
  isThirdPartyReturn,
  resolveGuaranteeResolution,
} from '../../domain/return-rules';
import { resolveLiquidationBreakdown, roundMoney } from '../../../rentals/domain/rental-file-rules';
import { evidenceZoneLabel } from '../../../../common/domain/checklist-evidence';
import {
  AlcoholEscalationResponse,
  ManualLateChargeResponse,
  CosmeticTariffResponse,
  ResponsibilityDocumentResponse,
  ImmobilizationChargeResponse,
  ReturnDamageResponse,
  ReturnEvidenceResponse,
  ReturnResponse,
  ReturnAlertItemResponse,
  ReturnAlertsResponse,
  ReturnLatenessChargeResponse,
  ReturnLatenessResponse,
  ReturnReminderInboxItemResponse,
  ReturnReminderResponse,
  ImmobilizationAlertResponse,
  WarrantyReleaseAlertResponse,
} from './dto/return.response';

export function toReturnDamageResponse(
  record: ReturnDamageRecord,
  rentalReturn?: Pick<ReturnRecord, 'version'>,
  customerRiskStatus?: CustomerRiskStatus,
): ReturnDamageResponse {
  return {
    id: record.id,
    returnId: record.returnId,
    origin: record.origin,
    severity: record.severity,
    damagedZone: record.damagedZone,
    estimatedAmount: record.estimatedAmount,
    externalReportReference: record.externalReportReference,
    description: record.description,
    createdAt: record.createdAt.toISOString(),
    ...(rentalReturn ? { returnVersion: rentalReturn.version, returnEtag: `"${rentalReturn.version}"` } : {}),
    ...(customerRiskStatus ? { customerRiskStatus } : {}),
  };
}

export function toImmobilizationChargeResponse(
  record: ImmobilizationChargeRecord,
  rentalReturn?: Pick<ReturnRecord, 'version'>,
): ImmobilizationChargeResponse {
  return {
    id: record.id,
    returnId: record.returnId,
    damageId: record.damageId,
    daysCharged: record.daysCharged,
    dailyRate: record.dailyRate,
    totalAmount: record.totalAmount,
    notes: record.notes,
    createdAt: record.createdAt.toISOString(),
    ...(rentalReturn ? { returnVersion: rentalReturn.version, returnEtag: `"${rentalReturn.version}"` } : {}),
  };
}

export function toReturnEvidenceResponse(record: ReturnEvidenceRecord): ReturnEvidenceResponse {
  return {
    id: record.id,
    returnId: record.returnId,
    type: record.type,
    zone: record.zone,
    etiqueta: evidenceZoneLabel(record.zone),
    objectUrl: record.objectUrl,
    durationSeconds: record.durationSeconds ?? null,
    createdAt: record.uploadedAt.toISOString(),
    capture: captureToResponse(record.capture),
  };
}

export function toCosmeticTariffResponse(items: readonly CosmeticTariffItem[]): CosmeticTariffResponse {
  return { items: items.map((i) => ({ code: i.code, name: i.name, pricePen: i.pricePen })) };
}

function toManualLateChargeResponse(record: ReturnRecord): ManualLateChargeResponse | null {
  if (record.lateChargeAmount === null || record.lateChargeAmount === undefined) return null;
  return {
    amount: record.lateChargeAmount,
    notes: record.lateChargeNotes ?? null,
    registeredById: record.lateChargeRegisteredById ?? '',
    registeredAt: record.lateChargeRegisteredAt ? record.lateChargeRegisteredAt.toISOString() : '',
  };
}

function toAlcoholEscalationResponse(record: ReturnRecord): AlcoholEscalationResponse | null {
  if (!record.alcoholEscalationDecision) return null;
  return {
    decision: record.alcoholEscalationDecision,
    markCustomerRed: record.alcoholEscalationMarkedRed ?? false,
    notes: record.alcoholEscalationNotes ?? '',
    decidedById: record.alcoholEscalationDecidedById ?? '',
    decidedAt: record.alcoholEscalationDecidedAt ? record.alcoholEscalationDecidedAt.toISOString() : '',
  };
}

function toResponsibilityDocumentResponse(record: ReturnRecord): ResponsibilityDocumentResponse | null {
  if (!record.responsibilitySignerName || !record.responsibilitySignedAt) return null;
  return {
    signerName: record.responsibilitySignerName,
    signerIsHolder: record.responsibilitySignerIsHolder ?? true,
    signerRelationToHolder: record.responsibilitySignerRelation,
    signedAt: record.responsibilitySignedAt.toISOString(),
  };
}

export function toReturnReminderResponse(record: ReturnReminderRecord): ReturnReminderResponse {
  return {
    id: record.id,
    status: record.status,
    dueAt: record.dueAt.toISOString(),
    text: record.messageText,
    generatedAt: record.generatedAt.toISOString(),
    sentAt: record.sentAt ? record.sentAt.toISOString() : null,
    sentBy: record.sentBy,
    note: record.resultNote,
    attempts: record.attempts,
    version: record.version,
    etag: `"${record.version}"`,
  };
}

export function toReminderInboxItemResponse(item: ReminderInboxItem): ReturnReminderInboxItemResponse {
  return {
    returnId: item.returnId,
    rentalId: item.rentalId,
    returnStatus: item.returnStatus as ReturnReminderInboxItemResponse['returnStatus'],
    scheduledAt: item.scheduledAt.toISOString(),
    vehiclePlate: item.vehiclePlate,
    customerName: item.customerName,
    customerPhone: item.customerPhone,
    reminder: toReturnReminderResponse(item.reminder),
  };
}

function toWarrantyReleaseAlertResponse(alert: WarrantyReleaseAlert): WarrantyReleaseAlertResponse {
  return {
    level: alert.level,
    deadlineAt: alert.deadlineAt.toISOString(),
    hoursRemaining: Math.round(alert.hoursRemaining * 100) / 100,
  };
}

function toImmobilizationAlertResponse(alert: ImmobilizationAlert): ImmobilizationAlertResponse {
  return {
    since: alert.since.toISOString(),
    hoursElapsed: Math.round(alert.hoursElapsed * 100) / 100,
    pendingDays: alert.pendingDays,
    dailyRate: alert.dailyRate,
    suggestedAmount: alert.suggestedAmount,
  };
}

export function toReturnAlertsResponse(alerts: ReturnAlerts): ReturnAlertsResponse {
  return {
    warrantyRelease: alerts.warrantyRelease ? toWarrantyReleaseAlertResponse(alerts.warrantyRelease) : null,
    immobilization: alerts.immobilization ? toImmobilizationAlertResponse(alerts.immobilization) : null,
  };
}

export function toReturnAlertItemResponse(item: ReturnAlertItem): ReturnAlertItemResponse {
  return {
    type: item.type,
    returnId: item.returnId,
    rentalId: item.rentalId,
    returnStatus: item.returnStatus as ReturnAlertItemResponse['returnStatus'],
    returnVersion: item.returnVersion,
    vehiclePlate: item.vehiclePlate,
    customerName: item.customerName,
    receivedAt: item.receivedAt.toISOString(),
    warrantyRelease: item.warrantyRelease ? toWarrantyReleaseAlertResponse(item.warrantyRelease) : null,
    immobilization: item.immobilization ? toImmobilizationAlertResponse(item.immobilization) : null,
    lateCharge: item.lateCharge ? { lateMinutes: item.lateCharge.lateMinutes, lateToleranceMinutes: item.lateCharge.lateToleranceMinutes } : null,
  };
}

function resolveReturnSettlementBreakdown(record: ReturnRecord): {
  guaranteeAmount: number | null;
  retainedAmount: number | null;
  refundedAmount: number | null;
  extraToCollect: number | null;
} {
  if (record.depositRequired === false) {
    return { guaranteeAmount: null, retainedAmount: null, refundedAmount: null, extraToCollect: null };
  }
  const hasExplicit =
    record.guaranteeAmount !== undefined ||
    record.retainedAmount !== undefined ||
    record.refundedAmount !== undefined ||
    record.extraToCollect !== undefined;
  if (hasExplicit) {
    const guaranteeAmount = record.guaranteeAmount ?? null;
    const retainedAmount = record.retainedAmount ?? null;
    const refundedAmount = record.refundedAmount ?? null;
    const extraToCollect =
      record.extraToCollect !== undefined
        ? record.extraToCollect
        : guaranteeAmount !== null && retainedAmount !== null
          ? roundMoney(Math.max(retainedAmount - guaranteeAmount, 0))
          : null;
    return { guaranteeAmount, retainedAmount, refundedAmount, extraToCollect };
  }
  const deposit = record.rentalDeposit ?? null;
  const breakdown = resolveLiquidationBreakdown({
    depositRequired: true,
    deposit: deposit
      ? {
          originalAmount: deposit.originalAmount,
          reservationCreditAmount: deposit.reservationCreditAmount ?? 0,
          paymentAmount: deposit.paymentAmount,
          status: deposit.status,
        }
      : null,
    finalSettlementAmount: record.finalSettlementAmount,
    returnStatus: record.status,
  });
  return {
    guaranteeAmount: breakdown.guaranteeAmount,
    retainedAmount: breakdown.retainedAmount,
    refundedAmount: breakdown.refundedAmount,
    extraToCollect: breakdown.extraToCollect,
  };
}

export function toReturnResponse(
  record: ReturnRecord,
  options?: { canViewActors?: boolean; actorsMap?: ReadonlyMap<string, ResolvedActor> },
): ReturnResponse {
  const resolvedCreator = options?.canViewActors
    ? resolveActorFields({
        uid: record.createdBy,
        actorsMap: options.actorsMap,
        fallbackName: record.createdByName,
      })
    : { correo: null, nombre: null };
  const resolvedNotifier = record.holderNotificationSentBy
    ? resolveActorFields({
        uid: record.holderNotificationSentBy,
        actorsMap: options?.actorsMap,
        fallbackName: record.holderNotificationSentBy,
      })
    : { correo: null, nombre: null };
  const settlementBreakdown = resolveReturnSettlementBreakdown(record);
  const cargosAparte = (record.pendingCharges ?? []).map((c) => ({
    id: c.id,
    concepto: c.concept,
    descripcion: c.description,
    monto: c.amount,
    moneda: c.currency,
    estado: c.status,
  }));
  const pendingChargesSum = roundMoney(
    cargosAparte.filter((c) => c.estado === 'PENDING').reduce((acc, c) => acc + c.monto, 0),
  );
  const damagesSum = roundMoney(
    (record.damages ?? []).reduce((acc, d) => acc + (d.estimatedAmount ?? 0), 0),
  );
  const immobSum = roundMoney(
    (record.immobilizationCharges ?? []).reduce((acc, c) => acc + c.totalAmount, 0),
  );
  const estimatedTotalCharges = roundMoney(
    damagesSum + immobSum + (record.lateChargeAmount ?? 0) + (record.fuelPenaltyAmount ?? 0),
  );
  const guaranteeForResolution =
    settlementBreakdown.guaranteeAmount ??
    (record.rentalDeposit ? Number(record.rentalDeposit.originalAmount) : null);
  const estimatedExcess =
    record.depositRequired !== false &&
    guaranteeForResolution !== null &&
    estimatedTotalCharges > guaranteeForResolution
      ? roundMoney(estimatedTotalCharges - guaranteeForResolution)
      : 0;
  const effectiveExtraToCollect =
    record.depositRequired === false
      ? null
      : pendingChargesSum > 0
        ? roundMoney(Math.max(settlementBreakdown.extraToCollect ?? 0, pendingChargesSum))
        : settlementBreakdown.extraToCollect;
  const saldoPendienteMonto =
    pendingChargesSum > 0
      ? pendingChargesSum
      : effectiveExtraToCollect !== null && effectiveExtraToCollect > 0
        ? roundMoney(effectiveExtraToCollect)
        : estimatedExcess;
  const resolucionGarantia = resolveGuaranteeResolution({
    depositRequired: record.depositRequired ?? true,
    guaranteeAmount: guaranteeForResolution,
    refundedAmount: settlementBreakdown.refundedAmount,
    totalCharges: estimatedTotalCharges,
    depositStatus: record.rentalDeposit?.status ?? null,
  });
  return {
    id: record.id,
    organizationId: record.organizationId,
    operatingCompanyId: record.operatingCompanyId,
    branchId: record.branchId,
    rentalId: record.rentalId,
    vehicleId: record.vehicleId,
    customerId: record.customerId,
    vehiclePlate: record.vehiclePlate,
    customerName: record.customerName,
    depositRequired: record.depositRequired ?? true,
    status: record.status,
    custodyHolder: record.custodyHolder,
    customerPresent: record.customerPresent,
    mileageAtReturn: record.mileageAtReturn,
    fuelLevelAtReturn: record.fuelLevelAtReturn,
    vehicleFuelPenaltyPerLine: record.vehicleFuelPenaltyPerLine ?? null,
    fuelMaxLines: record.vehicleFuelMaxLines ?? null,
    ...(record.deliveryOdometerKm !== undefined ? { deliveryOdometerKm: record.deliveryOdometerKm } : {}),
    ...(record.deliveryFuelLines !== undefined ? { deliveryFuelLines: record.deliveryFuelLines } : {}),
    ...(record.returnOdometerKm !== undefined || record.returnFuelLines !== undefined
      ? {
          returnInspection: {
            odometerKm: record.returnOdometerKm ?? null,
            fuelLevelLines: record.returnFuelLines ?? null,
            fuelMaxLines: record.vehicleFuelMaxLines ?? null,
          },
        }
      : {}),
    alcoholTestResult: record.alcoholTestResult,
    alcoholTestNotes: record.alcoholTestNotes,
    alcoholEscalation: toAlcoholEscalationResponse(record),
    manualLateCharge: toManualLateChargeResponse(record),
    responsibilityDocument: toResponsibilityDocumentResponse(record),
    responsabilidadRequerida: isResponsibilityDocumentRequired(record),
    reminder: record.reminder ? toReturnReminderResponse(record.reminder) : null,
    ...(record.alerts ? { alerts: toReturnAlertsResponse(record.alerts) } : {}),
    ...(record.lateness !== undefined ? { lateness: record.lateness as ReturnLatenessResponse | null } : {}),
    ...(record.latenessCharge !== undefined ? { latenessCharge: record.latenessCharge as ReturnLatenessChargeResponse | null } : {}),
    scheduledAt: record.scheduledAt.toISOString(),
    receivedAt: record.receivedAt ? record.receivedAt.toISOString() : null,
    actualReturnAt: record.receivedAt ? record.receivedAt.toISOString() : null,
    inspectedAt: record.inspectedAt ? record.inspectedAt.toISOString() : null,
    closedAt: record.closedAt ? record.closedAt.toISOString() : null,
    finalSettlementAmount: record.finalSettlementAmount,
    guaranteeAmount: settlementBreakdown.guaranteeAmount,
    retainedAmount: settlementBreakdown.retainedAmount,
    refundedAmount: settlementBreakdown.refundedAmount,
    extraToCollect: effectiveExtraToCollect,
    retenidoDeGarantia: record.depositRequired === false ? 0 : settlementBreakdown.retainedAmount,
    cargosAparte,
    saldoPendienteCobro: { monto: saldoPendienteMonto, moneda: 'PEN' },
    resolucionGarantia,
    notificacionTitularPendiente: isThirdPartyReturn(record) && !record.holderNotificationSent,
    notes: record.notes,
    createdAt: record.createdAt.toISOString(),
    createdBy: record.createdBy,
    createdByEmail: options?.canViewActors ? resolvedCreator.correo : null,
    createdByName: options?.canViewActors ? resolvedCreator.nombre : null,
    ...(options?.canViewActors
      ? {
          registradoPor: record.createdBy
            ? {
                id: record.createdBy,
                correo: resolvedCreator.correo,
                nombre: resolvedCreator.nombre ?? UNKNOWN_ACTOR_LABEL,
              }
            : null,
          registradoEn: record.createdAt.toISOString(),
        }
      : {}),
    updatedAt: record.updatedAt.toISOString(),
    updatedBy: record.updatedBy,
    version: record.version,
    etag: `"${record.version}"`,
    damages: (record.damages ?? []).map((d) => toReturnDamageResponse(d)),
    immobilizationCharges: (record.immobilizationCharges ?? []).map((c) => toImmobilizationChargeResponse(c)),
    mechanicReportAccepted: record.mechanicReportAccepted ?? false,
    mechanicReportAcceptedAt: record.mechanicReportAcceptedAt ? record.mechanicReportAcceptedAt.toISOString() : null,
    mechanicReportAcceptedBy: record.mechanicReportAcceptedBy ?? null,
    mechanicReportNotes: record.mechanicReportNotes ?? null,
    legalEscalated: record.legalEscalated ?? false,
    legalEscalatedAt: record.legalEscalatedAt ? record.legalEscalatedAt.toISOString() : null,
    legalEscalatedBy: record.legalEscalatedBy ?? null,
    legalNotes: record.legalNotes ?? null,
    holderNotification: record.responsibilitySignerIsHolder === false ? {
      sent: Boolean(record.holderNotificationSent),
      sentAt: record.holderNotificationSentAt ? record.holderNotificationSentAt.toISOString() : null,
      sentBy: record.holderNotificationSentBy ?? null,
      sentByEmail: resolvedNotifier.correo,
      sentByName: resolvedNotifier.nombre,
      channel: record.holderNotificationChannel ?? null,
      observations: record.holderNotificationNotes ?? null,
      pending: !record.holderNotificationSent,
    } : null,
    identityVerification: record.returnIdentityVerified ? {
      verified: Boolean(record.returnIdentityVerified),
      documentType: record.returnIdentityDocumentType ?? null,
      documentNumber: record.returnIdentityDocumentNumber ?? null,
      matchesHolder: record.returnIdentityMatchesHolder ?? null,
      result: (record.returnIdentityResult as 'CONFORME' | 'NO_CONFORME') ?? null,
      verifiedAt: record.returnIdentityVerifiedAt ? record.returnIdentityVerifiedAt.toISOString() : null,
      verifiedBy: record.returnIdentityVerifiedBy ?? null,
      observation: record.returnIdentityNotes ?? null,
    } : null,
    ...(record.fuelPenaltyBreakdown ? { fuelPenaltyBreakdown: { ...record.fuelPenaltyBreakdown } } : {}),
    fuelPenalty: record.fuelPenaltyAmount !== null && record.fuelPenaltyAmount !== undefined ? {
      amount: record.fuelPenaltyAmount,
      notes: record.fuelPenaltyNotes ?? null,
      registeredById: record.fuelPenaltyRegisteredById ?? '',
      registeredAt: record.fuelPenaltyRegisteredAt ? record.fuelPenaltyRegisteredAt.toISOString() : '',
    } : null,
  };
}

export function toReturnZoneMarksResponse(result: RecordZoneMarksResult): ReturnZoneMarksResponse {
  return {
    returnId: result.returnId,
    marks: result.marks.map((m) => ({ zone: m.zone, mark: m.mark, markedBy: m.markedBy, markedAt: m.markedAt.toISOString() })),
    complete: result.complete,
    route: result.route,
  };
}
