import type { Prisma } from '@prisma/client';
import type { EvidenceCaptureMetadata } from '../../../../common/domain/evidence-capture';
import {
  ReturnStatus,
  CustodyHolder,
  DamageOrigin,
  DamageSeverity,
  ReturnFuelLevel,
  AlcoholTestResult,
  AlcoholEscalationDecision,
  ReturnEvidenceType,
} from '../../domain/return-status';
import type { ReturnReminderStatus } from '../../domain/return-reminder';
import type { ReturnAlerts } from '../../domain/return-alerts';
import type { FuelPenaltyBreakdown } from '../../domain/return-fuel-breakdown';
import type { LatenessExtensionInfo, ReturnLateness, ReturnLatenessCharge } from '../../domain/return-lateness';

export interface ReturnScope {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
}

export interface ReturnDamageRecord {
  id: string;
  returnId: string;
  origin: DamageOrigin;
  severity: DamageSeverity;
  damagedZone: string | null;
  estimatedAmount: number | null;
  externalReportReference: string | null;
  description: string | null;
  createdAt: Date;
}

export interface ImmobilizationChargeRecord {
  id: string;
  returnId: string;
  damageId: string | null;
  daysCharged: number;
  dailyRate: number;
  totalAmount: number;
  notes: string | null;
  createdAt: Date;
}

export interface ReturnEvidenceRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  returnId: string;
  type: ReturnEvidenceType;
  zone: string;
  objectUrl: string;
  durationSeconds?: number | null;
  uploadedBy: string;
  uploadedAt: Date;
  /** Metadatos de captura con cámara (null si no hay). */
  capture?: EvidenceCaptureMetadata | null;
}

/** DEV-01 / BR-DEV-004: recordatorio previo 3 h antes de la hora pactada (envío manual-asistido). */
export interface ReturnPendingChargeRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  returnId: string;
  rentalId: string;
  customerId: string;
  concept: string;
  description: string;
  amount: number;
  currency: string;
  status: string;
  createdBy: string;
  createdAt: Date;
}

export interface UpsertReturnPendingChargeInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  returnId: string;
  rentalId: string;
  customerId: string;
  concept: 'MULTA_COMBUSTIBLE' | 'DANO' | 'RETRASO' | 'PARALIZACION' | 'DEDUCCION_MANUAL' | string;
  description: string;
  amount: number;
  currency?: string;
  createdBy: string;
}

export interface ReturnReminderRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  returnId: string;
  status: ReturnReminderStatus;
  dueAt: Date;
  messageText: string;
  generatedAt: Date;
  sentAt: Date | null;
  sentBy: string | null;
  resultNote: string | null;
  attempts: number;
  version: number;
}

export interface ReturnRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  rentalId: string;
  vehicleId: string;
  customerId: string;
  vehiclePlate: string | null;
  customerName: string | null;
  status: ReturnStatus;
  custodyHolder: CustodyHolder;
  customerPresent: boolean;
  mileageAtReturn: number | null;
  fuelLevelAtReturn: ReturnFuelLevel | null;
  alcoholTestResult: AlcoholTestResult | null;
  alcoholTestNotes: string | null;
  /** PROP-014: decisión provisional de Gerencia ante alcolímetro desfavorable (null = sin resolver). */
  alcoholEscalationDecision: AlcoholEscalationDecision | null;
  alcoholEscalationMarkedRed: boolean | null;
  alcoholEscalationNotes: string | null;
  alcoholEscalationDecidedById: string | null;
  alcoholEscalationDecidedAt: Date | null;
  /** BR-DEV-009 / DAT-DEV-005: documento de responsabilidad firmado al completar la inspección. */
  responsibilitySignerName: string | null;
  responsibilitySignerIsHolder: boolean | null;
  responsibilitySignerRelation: string | null;
  responsibilitySignatureData: string | null;
  responsibilitySignedAt: Date | null;
  /** DEC-DEV-LATE-CHARGE-002: cargo por retraso MANUAL (último registro); null/ausente = sin registrar. */
  lateChargeAmount?: number | null;
  lateChargeNotes?: string | null;
  lateChargeRegisteredById?: string | null;
  lateChargeRegisteredAt?: Date | null;
  /** dailyRate vigente del vehículo del alquiler (TDD §9.3); null si el vehículo no tiene tarifa. */
  vehicleDailyRate: number | null;
  /** DEC-ALQ-COMPANY-DRIVER-004: false = alquiler con conductor de la empresa, sin garantia (liberacion/devolucion N/A). Default true. */
  depositRequired?: boolean;
  /** Garantía del alquiler (null = sin garantía, p. ej. con conductor de la empresa). */
  rentalDeposit?: {
    originalAmount: number;
    currency: string;
    reservationCreditAmount?: number;
    paymentAmount?: number | null;
    status?: string | null;
  } | null;
  /** Ampliaciones del alquiler (para verificar aviso/pago previo del retraso). */
  rentalExtensions?: LatenessExtensionInfo[];
  scheduledAt: Date;
  receivedAt: Date | null;
  inspectedAt: Date | null;
  inspectedBy?: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  finalSettlementAmount: number | null;
  /** A6 (Hallazgo 16): montos explícitos de liquidación de garantía para consistencia entre cierre y expediente. */
  guaranteeAmount?: number | null;
  retainedAmount?: number | null;
  refundedAmount?: number | null;
  extraToCollect?: number | null;
  notes: string | null;
  createdAt: Date;
  createdBy: string;
  createdByName?: string | null;
  updatedAt: Date;
  updatedBy: string;
  version: number;
  damages?: ReturnDamageRecord[];
  immobilizationCharges?: ImmobilizationChargeRecord[];
  evidences?: ReturnEvidenceRecord[];
  /** H-D2 (10-dic-2026): cargos pendientes a cobrar aparte cuando no hay garantía. */
  pendingCharges?: ReturnPendingChargeRecord[];
  /** Recordatorio previo (null = aún no generado). Lo carga el repositorio junto con el agregado. */
  reminder?: ReturnReminderRecord | null;
  /** Alertas calculadas con el reloj (garantía 24 h / inmovilización > 24 h); solo las pueblan las consultas. */
  alerts?: ReturnAlerts;
  /** Retraso frente a la hora pactada con tolerancia de 30 min (BR-DEV-003); solo lo pueblan las consultas. null = no aplica. */
  lateness?: ReturnLateness | null;
  /** Cargo sugerido/calculado para el retraso; solo lo pueblan las consultas. */
  latenessCharge?: ReturnLatenessCharge | null;
  /** O-69: desglose de la multa de combustible (líneas x precio por línea); solo lo puebla GET detalle. */
  fuelPenaltyBreakdown?: FuelPenaltyBreakdown | null;
  /** Tarifa de penalidad por combustible por línea faltante del vehículo */
  vehicleFuelPenaltyPerLine?: number | null;
  /** 2026-12-04: máximo de líneas del tablero de combustible del vehículo (null si falta en Flota). */
  vehicleFuelMaxLines?: number | null;
  /** 2026-12-04: odómetro del RNC de entrega (para validar kilometraje en el checklist de devolución). */
  deliveryOdometerKm?: number | null;
  /** 2026-12-04: líneas de combustible del RNC de entrega. */
  deliveryFuelLines?: number | null;
  /** 2026-12-04: odómetro del RNC de devolución (única fuente de verdad). */
  returnOdometerKm?: number | null;
  /** 2026-12-04: líneas de combustible del RNC de devolución (única fuente de verdad). */
  returnFuelLines?: number | null;
  mechanicReportAccepted?: boolean | null;
  mechanicReportAcceptedAt?: Date | null;
  mechanicReportAcceptedBy?: string | null;
  mechanicReportNotes?: string | null;
  legalEscalated?: boolean | null;
  legalEscalatedAt?: Date | null;
  legalEscalatedBy?: string | null;
  legalNotes?: string | null;
  holderNotificationSent?: boolean;
  holderNotificationSentAt?: Date | null;
  holderNotificationSentBy?: string | null;
  holderNotificationChannel?: string | null;
  holderNotificationNotes?: string | null;
  returnIdentityVerified?: boolean;
  returnIdentityDocumentType?: string | null;
  returnIdentityDocumentNumber?: string | null;
  returnIdentityMatchesHolder?: boolean | null;
  returnIdentityResult?: string | null;
  returnIdentityVerifiedAt?: Date | null;
  returnIdentityVerifiedBy?: string | null;
  returnIdentityNotes?: string | null;
  fuelPenaltyAmount?: number | null;
  fuelPenaltyNotes?: string | null;
  fuelPenaltyRegisteredById?: string | null;
  fuelPenaltyRegisteredAt?: Date | null;
}

export interface CreateReturnInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  rentalId: string;
  vehicleId: string;
  customerId: string;
  scheduledAt: Date;
  status?: ReturnStatus;
  custodyHolder?: CustodyHolder;
  customerPresent?: boolean;
  mileageAtReturn?: number;
  fuelLevelAtReturn?: ReturnFuelLevel;
  receivedAt?: Date;
  notes?: string;
  createdBy: string;
  createdByName?: string | null;
  returnIdentityVerified?: boolean;
  returnIdentityDocumentType?: string | null;
  returnIdentityDocumentNumber?: string | null;
  returnIdentityMatchesHolder?: boolean | null;
  returnIdentityResult?: string | null;
  returnIdentityVerifiedAt?: Date | null;
  returnIdentityVerifiedBy?: string | null;
  returnIdentityNotes?: string | null;
}

export interface UpdateReturnInput {
  id: string;
  scope: ReturnScope;
  expectedVersion: number;
  status?: ReturnStatus;
  custodyHolder?: CustodyHolder;
  customerPresent?: boolean;
  mileageAtReturn?: number;
  fuelLevelAtReturn?: ReturnFuelLevel;
  alcoholTestResult?: AlcoholTestResult;
  alcoholTestNotes?: string;
  alcoholEscalationDecision?: AlcoholEscalationDecision;
  alcoholEscalationMarkedRed?: boolean;
  alcoholEscalationNotes?: string;
  alcoholEscalationDecidedById?: string;
  alcoholEscalationDecidedAt?: Date;
  responsibilitySignerName?: string;
  responsibilitySignerIsHolder?: boolean;
  responsibilitySignerRelation?: string;
  responsibilitySignatureData?: string;
  responsibilitySignedAt?: Date;
  lateChargeAmount?: number;
  lateChargeNotes?: string;
  lateChargeRegisteredById?: string;
  lateChargeRegisteredAt?: Date;
  fuelPenaltyAmount?: number;
  fuelPenaltyNotes?: string;
  fuelPenaltyRegisteredById?: string;
  fuelPenaltyRegisteredAt?: Date;
  receivedAt?: Date;
  inspectedAt?: Date;
  inspectedBy?: string;
  closedAt?: Date;
  closedBy?: string;
  finalSettlementAmount?: number;
  notes?: string;
  updatedBy: string;
  mechanicReportAccepted?: boolean;
  mechanicReportAcceptedAt?: Date | null;
  mechanicReportAcceptedBy?: string | null;
  mechanicReportNotes?: string | null;
  legalEscalated?: boolean;
  legalEscalatedAt?: Date | null;
  legalEscalatedBy?: string | null;
  legalNotes?: string | null;
  holderNotificationSent?: boolean;
  holderNotificationSentAt?: Date | null;
  holderNotificationSentBy?: string | null;
  holderNotificationChannel?: string | null;
  holderNotificationNotes?: string | null;
  returnIdentityVerified?: boolean;
  returnIdentityDocumentType?: string | null;
  returnIdentityDocumentNumber?: string | null;
  returnIdentityMatchesHolder?: boolean | null;
  returnIdentityResult?: string | null;
  returnIdentityVerifiedAt?: Date | null;
  returnIdentityVerifiedBy?: string | null;
  returnIdentityNotes?: string | null;
}

export interface ListReturnsFilter extends ReturnScope {
  status?: ReturnStatus;
  cursor?: { createdAt: Date; id: string };
  limit: number;
  createdBy?: string;
}

export interface AddDamageInput {
  returnId: string;
  origin: DamageOrigin;
  severity: DamageSeverity;
  damagedZone?: string;
  estimatedAmount?: number;
  externalReportReference?: string;
  description?: string;
}

export interface AddImmobilizationChargeInput {
  returnId: string;
  damageId?: string;
  daysCharged: number;
  dailyRate: number;
  totalAmount: number;
  notes?: string;
}

export interface AddEvidenceInput {
  organizationId: string;
  operatingCompanyId: string;
  returnId: string;
  type: ReturnEvidenceType;
  zone: string;
  objectUrl: string;
  durationSeconds?: number | null;
  uploadedBy: string;
  capture?: EvidenceCaptureMetadata | null;
}

export interface ReturnEvidenceCounts {
  photos: number;
  videos: number;
}

export abstract class ReturnRepositoryPort {
  abstract create(input: CreateReturnInput, tx?: Prisma.TransactionClient): Promise<ReturnRecord>;
  abstract findById(id: string, scope: ReturnScope, tx?: Prisma.TransactionClient): Promise<ReturnRecord | null>;
  abstract findByRentalId(rentalId: string, scope: ReturnScope, tx?: Prisma.TransactionClient): Promise<ReturnRecord | null>;
  abstract update(input: UpdateReturnInput, tx?: Prisma.TransactionClient): Promise<ReturnRecord>;
  abstract list(filter: ListReturnsFilter): Promise<ReturnRecord[]>;
  abstract addDamage(input: AddDamageInput, tx?: Prisma.TransactionClient): Promise<ReturnDamageRecord>;
  abstract addImmobilizationCharge(input: AddImmobilizationChargeInput, tx?: Prisma.TransactionClient): Promise<ImmobilizationChargeRecord>;
  abstract addEvidence(input: AddEvidenceInput, tx?: Prisma.TransactionClient): Promise<ReturnEvidenceRecord>;
  /**
   * API-1 / A1: inserción atómica con bloqueo `FOR UPDATE` sobre `rental_returns`,
   * idempotencia por objectUrl y validación de topes de fotos/videos del checklist.
   */
  addEvidenceWithinChecklistLimits?(
    input: AddEvidenceInput,
    scope: ReturnScope,
    limits: { maxPhotos: number; maxVideos: number; enforceLimits: boolean },
  ): Promise<ReturnEvidenceRecord>;
  /** O-67: busca una evidencia ya registrada con ese objectUrl en la devolucion (idempotencia ante reintentos del cliente). */
  abstract findEvidenceByObjectUrl(
    returnId: string,
    objectUrl: string,
    scope: ReturnScope,
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnEvidenceRecord | null>;
  abstract listEvidences(returnId: string, scope: ReturnScope): Promise<ReturnEvidenceRecord[]>;
  /** Elimina una evidencia de la devolucion dentro del scope; devuelve false si no existia. */
  abstract deleteEvidence(returnId: string, evidenceId: string, scope: ReturnScope, tx?: Prisma.TransactionClient): Promise<boolean>;
  abstract countEvidenceByType(
    returnId: string,
    scope: ReturnScope,
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnEvidenceCounts>;
  /** H-D2 (10-dic-2026): persiste de forma idempotente cargos a cobrar aparte en devoluciones sin garantía. */
  upsertPendingCharges?(
    charges: readonly UpsertReturnPendingChargeInput[],
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnPendingChargeRecord[]>;
}
