/**
 * EXP-01 - Expediente digital del alquiler. Espeja `RentalFileResponse` de packages/contracts/openapi/rentals.yaml.
 * Es una VISTA consolidada de datos existentes (BR-EXP-001): nada de esto se persiste ni se vuelve a pedir.
 * Los campos que el sistema no guarda salen `null` (no se inventan); el front los muestra como "No registrado".
 */
export type RentalFileItemStatus = 'PRESENT' | 'MISSING' | 'NOT_APPLICABLE';

export type NotaryBiometricStatus = 'NOT_APPLICABLE' | 'PENDING' | 'CONFORME' | 'NO_CONFORME';

import type { RentalContractLifecycleStatus } from './rental.response';
import type { RentalChargeBreakdownLine } from '../../../domain/rental-charge-breakdown';

export interface RentalFileRequirementResponse {
  code: string;
  label: string;
  status: RentalFileItemStatus;
  documentUrl: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  verifiedByEmail?: string | null;
  verifiedByName?: string | null;
}

export interface RentalFileOtherEvidenceItemResponse {
  zone: string;
  type: string;
  label: string;
  /** H-N1b (10-dic-2026): etiqueta en español para exportaciones y expediente imprimible. */
  etiqueta?: string;
  url: string | null;
}

export interface RentalFileInspectionResponse {
  performed: boolean;
  inspectedAt: string | null;
  inspectedBy: string | null;
  inspectedById?: string | null;
  inspectedByEmail?: string | null;
  inspectedByName?: string | null;
  formatCode: string | null;
  odometerKm: number | null;
  fuelLevelLines: number | null;
  fuelMaxLines?: number | null;
  photoCount: number;
  videoCount: number;
  checklistPhotoCount?: number;
  checklistVideoCount?: number;
  otherEvidenceCount?: Record<string, number>;
  otherEvidenceTotal?: number;
  otherEvidence?: RentalFileOtherEvidenceItemResponse[];
  fuelPhotoUrl?: string | null;
  odometerPhotoUrl?: string | null;
  evidenceUrls: string[];
}

export interface RentalFileRentPaymentResponse {
  amount: number;
  currency: string;
  method: string;
  paidAt: string;
  operationNumber: string | null;
  voucherEvidenceId: string | null;
  voucherUrl: string | null;
  lines?: RentalChargeBreakdownLine[];
  summaryText?: string;
}

export interface RentalFilePendingChargeResponse {
  id: string;
  concepto: string;
  descripcion: string;
  monto: number;
  moneda: string;
  estado: string;
}

export interface RentalFileResponse {
  id: string;
  code: string;
  fileCode: string;
  status: string;
  companyId: string;
  branchId: string;
  createdBy: string | null;
  createdByEmail?: string | null;
  createdByName: string | null;
  verifiedAt: string | null;
  verifiedById: string | null;
  verifiedByEmail?: string | null;
  verifiedByName: string | null;
  reniecVerifiedById: string | null;
  reniecVerifiedByEmail?: string | null;
  reniecVerifiedByName: string | null;
  alcoholTestedAt: string | null;
  alcoholTestedById: string | null;
  alcoholTestedByEmail?: string | null;
  alcoholTestedByName: string | null;
  notaryBiometricStatus: NotaryBiometricStatus;
  rentPayment: RentalFileRentPaymentResponse | null;
  checklistPhotoCount: number;
  checklistVideoCount: number;
  otherEvidenceCount: Record<string, number>;
  client: {
    id: string;
    name: string;
    documentType: string;
    documentNumber: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    nationality: string;
  };
  vehicle: {
    id: string;
    plate: string;
    brand: string;
    model: string;
    year: number | null;
    category: string | null;
    status: string | null;
    fuelMaxLines?: number | null;
  };
  /** 2026-12-04: máximo de líneas del medidor de combustible del vehículo (1..64; null si falta en Flota). */
  fuelMaxLines?: number | null;
  plan: {
    type: string;
    name: string;
    dailyRate: number;
    includedKmPerDay: number | null;
  };
  dates: {
    startAt: string;
    scheduledReturnAt: string;
    /** Devolución real: fecha y hora de la recepción física del vehículo. */
    actualReturnAt: string | null;
    /** Fecha de cierre formal de la devolución (aparte de la recepción física). */
    closedAt?: string | null;
    daysCount: number;
  };
  costs: {
    dailyRate: number;
    daysCount: number;
    rentalTotal: number;
    depositAmount: number;
    companyDriverDailyRate: number | null;
    companyDriverTotal?: number | null;
    chargeLines?: RentalChargeBreakdownLine[];
    chargeBreakdownSummary?: string | null;
    airportServiceAmount: number | null;
    lateFee: number | null;
    fuelPenalty: number | null;
    manualDiscountsTotal: number | null;
    finalTotal: number | null;
    guaranteeAmount?: number | null;
    retainedAmount?: number | null;
    refundedAmount?: number | null;
    extraToCollect?: number | null;
  };
  requirements: RentalFileRequirementResponse[];
  verifications: {
    reniec: {
      status: string;
      reason: string | null;
      verifiedAt?: string | null;
      verifiedBy?: string | null;
      verifiedById?: string | null;
      verifiedByEmail?: string | null;
      verifiedByName?: string | null;
      identityMode?: string | null;
      verifierName?: string | null;
      result?: string | null;
      backgroundCheckReviewed?: boolean | null;
      documentUrl?: string | null;
    };
    mtc: {
      status: 'PRESENT' | 'NOT_APPLICABLE';
      reason: string;
      documentUrl?: string | null;
    };
    notaryBiometric: {
      status: NotaryBiometricStatus;
      verified: boolean;
      verifiedAt: string | null;
      verifiedBy: string | null;
      verifiedById?: string | null;
      verifiedByEmail?: string | null;
      verifiedByName?: string | null;
      transactionId: string | null;
      documentUrl?: string | null;
      /** Bloque F3: traza de evaluación notarial y autorización de excepción en el expediente. */
      result?: string | null;
      approvedById?: string | null;
      approvedByEmail?: string | null;
      approvedByName?: string | null;
      justification?: string | null;
      requestedAttendanceAt?: string | null;
      scheduleReasonCode?: string | null;
      notaryScheduleSnapshot?: string | null;
      nextAvailableSlotAt?: string | null;
    };
    alcoholTest: {
      performed: boolean;
      result: string | null;
      testedAt: string | null;
      testedBy: string | null;
      testedById?: string | null;
      testedByEmail?: string | null;
      testedByName?: string | null;
      photoUrl: string | null;
      videoUrl?: string | null;
      notes: string | null;
    };
  };
  contract: {
    type: string | null;
    notaryName: string | null;
    signedAt: string | null;
    signedBy: string | null;
    signatureConfirmed: boolean | null;
    fingerprintTaken: boolean | null;
    documentUrl: string | null;
    contractNumber: string | null;
    contractStatus: RentalContractLifecycleStatus;
    contractVoidedAt: string | null;
    contractVoidReason: string | null;
    contractPrintCount: number;
    contractLastPrintedAt: string | null;
  };
  payments: {
    reservation: {
      amount: number | null;
      paidAt: string | null;
      operationNumber: string | null;
      voucherUrl: string | null;
    };
    rental: {
      amount: number | null;
      paidAt: string | null;
      paymentMethod: string | null;
      operationNumber: string | null;
      voucherUrl: string | null;
      lines?: RentalChargeBreakdownLine[];
      summaryText?: string | null;
    };
    /** H-D2 (10-dic-2026): cargos pendientes a cobrar aparte (p. ej. multa de combustible sin garantía). */
    pendingCharges?: RentalFilePendingChargeResponse[];
    deposit: {
      amount: number | null;
      depositedAmount: number | null;
      /** Parte de la garantia cubierta por el monto de la reserva (0 en alquiler directo). */
      reservationCreditAmount: number | null;
      /** Lo cobrado al formalizar por la garantia (la diferencia); 0 si la reserva la cubrio toda. */
      amountCollected: number | null;
      guaranteeAmount?: number | null;
      status: string | null;
      paymentMethod: string | null;
      operationNumber: string | null;
      voucherUrl: string | null;
      /** Devolucion de la garantia (28-dic-2026): acta escaneada, voucher firmado y acta de deslinde (opcional). */
      returnActUrl?: string | null;
      returnVoucherUrl?: string | null;
      disclaimerActUrl?: string | null;
      returnedAmount: number | null;
      refundedAmount?: number | null;
      retainedAmount: number | null;
      extraToCollect?: number | null;
      settledAt: string | null;
    };
  };
  deliveryInspection: RentalFileInspectionResponse;
  returnInspection: RentalFileInspectionResponse;
  incidents: Array<{
    id: string;
    type: string;
    severity: string;
    status: string;
    description: string;
    createdAt: string;
  }>;
  returnClosure: {
    closed: boolean;
    closedAt: string | null;
    closedBy: string | null;
    closedById?: string | null;
    closedByEmail?: string | null;
    closedByName?: string | null;
    damagesTotal: number | null;
    latenessFee: number | null;
    fuelPenalty: number | null;
    manualDiscountsTotal: number | null;
    finalSettlementAmount: number | null;
    guaranteeAmount?: number | null;
    retainedAmount?: number | null;
    refundedAmount?: number | null;
    extraToCollect?: number | null;
    /** H-D2 (10-dic-2026): explícito en devoluciones sin garantía (0) junto con cargosAparte. */
    retenidoDeGarantia?: number | null;
    cargosAparte?: RentalFilePendingChargeResponse[];
    /** H-D5 (10-dic-2026): saldo pendiente de cobro al cliente (excedente sobre la garantía o cargos sin garantía). */
    saldoPendienteCobro?: { monto: number; moneda: string };
    /** Punto 3 (10-dic-2026): indicador explícito de resolución de garantía. */
    resolucionGarantia?: 'LIBERAR' | 'RETENER_TODO' | 'SIN_GARANTIA';
    /** H-D3 (10-dic-2026): true si devolvió un tercero y falta notificación formal al titular. */
    notificacionTitularPendiente?: boolean;
    notes: string | null;
  } | null;
  completeness: {
    presentCount: number;
    requiredCount: number;
    percentage: number;
    items: Array<{ key: string; label: string; status: RentalFileItemStatus; details: string | null }>;
  };
  revalidationRequired?: {
    validation: boolean;
    notary: boolean;
    contract: boolean;
  };
  videoCounts?: {
    alcoholTest: number;
    bodyworkAndCabin: number;
    totalVideos: number;
  };
  reniecVerification?: {
    status: string;
    reason: string | null;
    verifiedAt?: string | null;
    verifiedBy?: string | null;
    verifiedById?: string | null;
    verifiedByEmail?: string | null;
    verifiedByName?: string | null;
    identityMode?: string | null;
    verifierName?: string | null;
    result?: string | null;
    backgroundCheckReviewed?: boolean | null;
    documentUrl?: string | null;
  };
  contractNumber: string | null;
  contractStatus: RentalContractLifecycleStatus;
  contractVoidedAt: string | null;
  contractVoidReason: string | null;
  contractPrintCount: number;
  contractLastPrintedAt: string | null;
  signedLinksLimited?: boolean;
}
