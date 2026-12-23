import { ReturnReminderStatus } from '../../../domain/return-reminder';
import type { EvidenceCaptureResponse } from '../../../../../common/domain/evidence-capture';
import { CustomerRiskStatus } from '../../../domain/customer-risk-status';
import {
  AlcoholEscalationDecision,
  AlcoholTestResult,
  CustodyHolder,
  DamageOrigin,
  DamageSeverity,
  ReturnEvidenceType,
  ReturnFuelLevel,
  ReturnStatus,
} from '../../../domain/return-status';

export interface ReturnDamageResponse {
  id: string;
  returnId: string;
  origin: DamageOrigin;
  severity: DamageSeverity;
  damagedZone: string | null;
  estimatedAmount: number | null;
  externalReportReference: string | null;
  description: string | null;
  createdAt: string;
  /** Versión/etag del expediente tras el comando (para el siguiente If-Match). Solo en assess-damage. */
  returnVersion?: number;
  returnEtag?: string;
  /** Semáforo del cliente resultante (NORMAL|AMBAR|ROJO, solo avanza). Solo en assess-damage. */
  customerRiskStatus?: CustomerRiskStatus;
}

export interface ImmobilizationChargeResponse {
  id: string;
  returnId: string;
  damageId: string | null;
  daysCharged: number;
  dailyRate: number;
  totalAmount: number;
  notes: string | null;
  createdAt: string;
  /** Versión/etag del expediente tras el comando (para el siguiente If-Match). Solo en charge-immobilization. */
  returnVersion?: number;
  returnEtag?: string;
}

/** BR-DEV-004 / DAT-DEV-001: recordatorio previo (envío manual-asistido por WhatsApp). */
export interface ReturnReminderResponse {
  id: string;
  status: ReturnReminderStatus;
  /** Hora pactada - 3 h. */
  dueAt: string;
  /** Texto generado por el sistema, listo para copiar/pegar en WhatsApp. */
  text: string;
  generatedAt: string;
  sentAt: string | null;
  sentBy: string | null;
  note: string | null;
  attempts: number;
  /** Versión del recordatorio = valor de If-Match de register-reminder. */
  version: number;
  etag: string;
}

export interface ReturnReminderInboxItemResponse {
  returnId: string;
  rentalId: string;
  returnStatus: ReturnStatus;
  scheduledAt: string;
  vehiclePlate: string | null;
  customerName: string | null;
  customerPhone: string | null;
  reminder: ReturnReminderResponse;
}

export interface WarrantyReleaseAlertResponse {
  level: 'DUE_SOON' | 'OVERDUE';
  deadlineAt: string;
  hoursRemaining: number;
}

export interface ImmobilizationAlertResponse {
  since: string;
  hoursElapsed: number;
  pendingDays: number;
  dailyRate: number | null;
  suggestedAmount: number | null;
}

export interface ReturnAlertsResponse {
  warrantyRelease: WarrantyReleaseAlertResponse | null;
  immobilization: ImmobilizationAlertResponse | null;
}

/** DEC-DEVREM-003: sugerencia de registrar el cargo por retraso manual (sin monto). */
export interface LateChargeSuggestionResponse {
  lateMinutes: number;
  lateToleranceMinutes: number;
}

export interface ReturnAlertItemResponse {
  type: 'WARRANTY_RELEASE' | 'IMMOBILIZATION' | 'LATE_CHARGE';
  returnId: string;
  rentalId: string;
  returnStatus: ReturnStatus;
  returnVersion: number;
  vehiclePlate: string | null;
  customerName: string | null;
  receivedAt: string;
  warrantyRelease: WarrantyReleaseAlertResponse | null;
  immobilization: ImmobilizationAlertResponse | null;
  lateCharge: LateChargeSuggestionResponse | null;
}

export interface AlcoholEscalationResponse {
  decision: AlcoholEscalationDecision;
  markCustomerRed: boolean;
  notes: string;
  decidedById: string;
  decidedAt: string;
}

/** DEC-DEV-LATE-CHARGE-002: cargo por retraso registrado MANUALMENTE (monto digitado, sin cálculo automático). */
export interface ManualLateChargeResponse {
  amount: number;
  notes: string | null;
  registeredById: string;
  registeredAt: string;
}

/** Nunca incluye signatureData (dato sensible de firma). */
export interface ResponsibilityDocumentResponse {
  signerName: string;
  signerIsHolder: boolean;
  signerRelationToHolder: string | null;
  signedAt: string;
}

export interface CosmeticTariffItemResponse {
  code: string;
  name: string;
  pricePen: number;
}

export interface CosmeticTariffResponse {
  items: CosmeticTariffItemResponse[];
}

export interface ReturnLatenessResponse {
  lateToleranceMinutes: number;
  lateMinutes: number;
  isLate: boolean;
  basis: 'RECEIVED' | 'NOW';
}

export interface ReturnLatenessChargeResponse {
  tier: 'NONE' | 'EXTRA_31_120' | 'EXTRA_121_300' | 'EXTRA_OVER_300';
  basis: 'RECEIVED' | 'NOW';
  informational: true;
  timeChargePercent: number;
  guaranteePenaltyPercent: number;
  dailyRate: string | null;
  guaranteeAmount: string | null;
  currency: string | null;
  suggestedTimeCharge: string | null;
  suggestedGuaranteePenalty: string | null;
  noticeAndPrepaymentVerified: boolean | null;
  severeBreach: boolean;
  severeBreachThresholdHours: number;
}

export interface ReturnResponse {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  rentalId: string;
  vehicleId: string;
  customerId: string;
  vehiclePlate: string | null;
  customerName: string | null;
  /** false = alquiler con conductor de la empresa: sin garantia; liberacion/devolucion de garantia N/A (sin alerta de 24 h). */
  depositRequired: boolean;
  status: ReturnStatus;
  custodyHolder: CustodyHolder;
  customerPresent: boolean;
  /** @deprecated 2026-12-04 (O-31): usar returnInspection.odometerKm (proveniente del RNC). */
  mileageAtReturn: number | null;
  /** @deprecated 2026-12-04 (O-31): usar returnInspection.fuelLevelLines (proveniente del RNC). */
  fuelLevelAtReturn: ReturnFuelLevel | null;
  /** Precio por línea de combustible fijado en Flota para el vehículo (decisión 28-oct #1); null si aún no se definió. */
  vehicleFuelPenaltyPerLine?: number | null;
  /** 2026-12-04: máximo de líneas del medidor de combustible del vehículo (1..64; null si falta completar en Flota). */
  fuelMaxLines?: number | null;
  /** 2026-12-04: kilometraje del RNC de la entrega (para validar odómetro en el checklist de devolución). */
  deliveryOdometerKm?: number | null;
  /** 2026-12-04: líneas de combustible del RNC de la entrega. */
  deliveryFuelLines?: number | null;
  /** 2026-12-04 (O-31): lecturas oficiales de devolución tomadas únicamente del RNC (Formato 06). */
  returnInspection?: {
    odometerKm: number | null;
    fuelLevelLines: number | null;
    fuelMaxLines: number | null;
  };
  alcoholTestResult: AlcoholTestResult | null;
  alcoholTestNotes: string | null;
  alcoholEscalation: AlcoholEscalationResponse | null;
  /** Cargo por retraso manual (null = sin registrar). */
  manualLateCharge: ManualLateChargeResponse | null;
  responsibilityDocument: ResponsibilityDocumentResponse | null;
  /** H-D4 (10-dic-2026): true cuando devuelve un tercero o DEVOLUCION_RESPONSABILIDAD_SIEMPRE=true; false con titular. */
  responsabilidadRequerida: boolean;
  /** Recordatorio previo 3 h antes de la hora pactada (null = aún no generado). */
  reminder: ReturnReminderResponse | null;
  /** Alertas operativas; solo en GET detalle y bandeja (las respuestas de comandos las omiten). */
  alerts?: ReturnAlertsResponse;
  /** BR-DEV-003: retraso con tolerancia de 30 min. Solo en GET /returns/{id} y GET /returns. */
  lateness?: ReturnLatenessResponse | null;
  /** DEC-DEV-LATE-CHARGE-001: cargo sugerido por retraso (informativo). Solo en GET /returns/{id} y GET /returns. */
  latenessCharge?: ReturnLatenessChargeResponse | null;
  scheduledAt: string;
  receivedAt: string | null;
  /** 2026-12-04 (DECIDIDO): «Devolución real» = fecha y hora de la recepción física del vehículo. */
  actualReturnAt?: string | null;
  inspectedAt: string | null;
  /** «Fecha de cierre» formal de la devolución (aparte de la recepción física). */
  closedAt: string | null;
  finalSettlementAmount: number | null;
  /** A6 (Hallazgo 16): desglose inequívoco de liquidación (garantía, retenido por la empresa y devuelto al cliente). */
  guaranteeAmount?: number | null;
  retainedAmount?: number | null;
  refundedAmount?: number | null;
  extraToCollect?: number | null;
  /** H-D2 (10-dic-2026): 0 en devoluciones sin garantía; en ese caso las multas/daños van en `cargosAparte`. */
  retenidoDeGarantia?: number | null;
  cargosAparte?: Array<{
    id: string;
    concepto: string;
    descripcion: string;
    monto: number;
    moneda: string;
    estado: string;
  }>;
  /** H-D5 (10-dic-2026): saldo pendiente de cobro al cliente (excedente sobre garantía o cargos sin garantía). */
  saldoPendienteCobro?: { monto: number; moneda: string };
  /** Punto 3 (10-dic-2026): indicador explícito de resolución de garantía. */
  resolucionGarantia?: 'LIBERAR' | 'RETENER_TODO' | 'SIN_GARANTIA';
  /** H-D3 (10-dic-2026): true cuando devuelve un tercero y aún no hay notificación formal registrada al titular. */
  notificacionTitularPendiente?: boolean;
  notes: string | null;
  createdAt: string;
  createdBy: string;
  createdByEmail?: string | null;
  createdByName?: string | null;
  /** H-N21 (10-dic-2026): solo incluido con permiso AUDIT.VIEW_ACTORS (Gerencia / Admin). */
  registradoPor?: { id: string; correo?: string | null; nombre: string } | null;
  registradoEn?: string | null;
  updatedAt: string;
  updatedBy: string;
  version: number;
  etag: string;
  damages: ReturnDamageResponse[];
  immobilizationCharges: ImmobilizationChargeResponse[];
  mechanicReportAccepted: boolean | null;
  mechanicReportAcceptedAt: string | null;
  mechanicReportAcceptedBy: string | null;
  mechanicReportNotes: string | null;
  legalEscalated: boolean | null;
  legalEscalatedAt: string | null;
  legalEscalatedBy: string | null;
  legalNotes: string | null;
  holderNotification?: HolderNotificationResponse | null;
  identityVerification?: ReturnIdentityVerificationResponse | null;
  fuelPenalty?: FuelPenaltyResponse | null;
  /** O-69: desglose de la multa de combustible (líneas faltantes x precio por línea). Solo en GET /returns/{id}. */
  fuelPenaltyBreakdown?: FuelPenaltyBreakdownResponse;
}

export interface FuelPenaltyBreakdownResponse {
  source: 'MANUAL' | 'RNC_LINES' | 'RECEPTION_LEVEL' | 'NONE';
  deliveryLines: number | null;
  returnLines: number | null;
  missingLines: number | null;
  pricePerLine: number | null;
  fuelMaxLines?: number | null;
  totalAmount: number | null;
}

export interface FuelPenaltyResponse {
  amount: number;
  notes: string | null;
  registeredById: string;
  registeredAt: string;
}

export interface ReturnIdentityVerificationResponse {
  verified: boolean;
  documentType: string | null;
  documentNumber: string | null;
  matchesHolder: boolean | null;
  result: 'CONFORME' | 'NO_CONFORME' | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  observation?: string | null;
}

export interface HolderNotificationResponse {
  sent: boolean;
  sentAt: string | null;
  sentBy: string | null;
  sentByEmail?: string | null;
  sentByName?: string | null;
  channel: string | null;
  observations: string | null;
  pending: boolean;
}

export interface ReturnEvidenceResponse {
  id: string;
  returnId: string;
  type: ReturnEvidenceType;
  zone: string;
  /** H-N1b (10-dic-2026): etiqueta en español de la zona de evidencia. */
  etiqueta: string;
  objectUrl: string;
  durationSeconds?: number | null;
  createdAt: string;
  /** Metadatos de captura con cámara; null si no hay. */
  capture?: EvidenceCaptureResponse | null;
}

export interface ReturnEvidenceUploadSessionResponse {
  uploadUrl: string;
  objectUrl: string;
  expiresAt: string;
}

/** DEV-05 / PD-07: marcas por zona persistidas + ruta resultante. */
export interface ReturnZoneMarkResponse {
  zone: string;
  mark: 'NO_DAMAGE' | 'DAMAGE';
  markedBy: string;
  markedAt: string;
}

export interface ReturnZoneMarksResponse {
  returnId: string;
  marks: ReturnZoneMarkResponse[];
  /** true = las 5 zonas tienen marca. */
  complete: boolean;
  /** NO_DAMAGE = las 5 zonas sin daño (ir a DEV-09); DAMAGE = al menos una con daño (ir a DEV-06); null = faltan zonas. */
  route: 'NO_DAMAGE' | 'DAMAGE' | null;
}
