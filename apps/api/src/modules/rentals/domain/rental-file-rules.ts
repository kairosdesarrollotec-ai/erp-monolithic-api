import { rentalBillableDays } from './company-driver-charge';
import { requiredDocumentsFor, type CustomerNationality } from './required-documents';

/**
 * Reglas puras del Expediente digital (EXP-01) y de los controles mensuales (EXP-02).
 * BR-EXP-001..002, BR-EXP-006..007. Sin I/O: el handler arma los insumos desde los datos existentes y estas funciones
 * deciden. Los controles (reporting) reutilizan estas mismas reglas para que expediente y reportes den las mismas cifras
 * (auditoria Paso 1d, D-03/D-04: no copiar numeros ni formulas).
 */

export type FileItemStatus = 'PRESENT' | 'MISSING' | 'NOT_APPLICABLE';

export interface FileCompletenessItem {
  key: string;
  label: string;
  status: FileItemStatus;
  details: string | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan, tarifa y costos
// ---------------------------------------------------------------------------------------------------------------------

export type RentalPlanCode = 'NORMAL' | 'PLUS' | 'LIBRE';

/** Fuente: comentario de `Vehicle.rateNormal/ratePlus/rateLibre` en schema.prisma (Normal 200 km/24h, Plus 300 km/24h, Libre sin tope). */
const PLAN_INFO: Readonly<Record<RentalPlanCode, { name: string; includedKmPerDay: number | null }>> = {
  NORMAL: { name: 'Plan Normal', includedKmPerDay: 200 },
  PLUS: { name: 'Plan Plus', includedKmPerDay: 300 },
  LIBRE: { name: 'Plan Libre', includedKmPerDay: null },
};

function asPlanCode(planCode: string | null | undefined): RentalPlanCode {
  return planCode === 'PLUS' || planCode === 'LIBRE' ? planCode : 'NORMAL';
}

export function rentalPlanName(planCode: string | null | undefined): string {
  return PLAN_INFO[asPlanCode(planCode)].name;
}

export function rentalPlanIncludedKm(planCode: string | null | undefined): number | null {
  return PLAN_INFO[asPlanCode(planCode)].includedKmPerDay;
}

export interface VehicleRates {
  dailyRate: unknown;
  rateNormal: unknown;
  ratePlus: unknown;
  rateLibre: unknown;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toNumberOrNull(value: unknown): number | null {
  return numberOrNull(value);
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Tarifa diaria del plan elegido, derivada de la tarifa ACTUAL del vehiculo (rentals no persiste snapshot; riesgo
 * documentado en el contrato). NORMAL cae a `dailyRate` si no hay `rateNormal` (misma regla que la cotizacion).
 * Si el vehiculo no tiene tarifa para el plan devuelve 0 (no se inventa un monto).
 */
export function resolvePlanDailyRate(planCode: string | null | undefined, vehicle: VehicleRates): number {
  const plan = asPlanCode(planCode);
  if (plan === 'PLUS') return numberOrNull(vehicle.ratePlus) ?? 0;
  if (plan === 'LIBRE') return numberOrNull(vehicle.rateLibre) ?? 0;
  return numberOrNull(vehicle.rateNormal) ?? numberOrNull(vehicle.dailyRate) ?? 0;
}

export interface RentalCostsInput {
  planCode: string | null | undefined;
  vehicle: VehicleRates;
  startAt: Date | null;
  expectedEndAt: Date | null;
  airportServiceAmount: number | null;
  lateFee: number | null;
  fuelPenalty: number | null;
}

export interface RentalCosts {
  dailyRate: number;
  daysCount: number;
  /** Tarifa diaria x dias pactados. */
  rentalTotal: number;
  /** Alquiler + servicio de aeropuerto + retraso + penalidad de combustible (cargos al cliente por el alquiler). */
  totalCost: number;
}

export function computeRentalCosts(input: RentalCostsInput): RentalCosts {
  const dailyRate = resolvePlanDailyRate(input.planCode, input.vehicle);
  const daysCount = rentalBillableDays(input.startAt, input.expectedEndAt);
  const rentalTotal = roundMoney(dailyRate * daysCount);
  const totalCost = roundMoney(
    rentalTotal + (input.airportServiceAmount ?? 0) + (input.lateFee ?? 0) + (input.fuelPenalty ?? 0),
  );
  return { dailyRate: roundMoney(dailyRate), daysCount, rentalTotal, totalCost };
}

export interface DepositAmountsInput {
  originalAmount?: unknown;
  reservationCreditAmount?: unknown;
  paymentAmount?: unknown;
  status?: string | null;
}

/**
 * BR-DEV-GAR-001: Garantía efectivamente depositada y validada.
 * - Si no hay depósito registrado: null.
 * - Si es alquiler con reserva donde la reserva cubrió el 100% de la garantía (paymentAmount es null):
 *   usa originalAmount (cubierto íntegro por la reserva).
 * - Si tiene cobro registrado al formalizar (paymentAmount !== null):
 *   suma reservationCreditAmount + paymentAmount.
 * - Si tiene crédito de reserva parcial pero sin cobro registrado de la diferencia:
 *   retorna reservationCreditAmount.
 * - Si es alquiler directo (sin crédito de reserva) y paymentAmount es null:
 *   no existe cobro validado registrado -> retorna null (sin respaldo ficticio).
 */
export function resolveDepositedAmount(deposit: DepositAmountsInput | null | undefined): number | null {
  if (!deposit) return null;

  const original = numberOrNull(deposit.originalAmount);
  const resCredit = numberOrNull(deposit.reservationCreditAmount) ?? 0;
  const payment = numberOrNull(deposit.paymentAmount);

  // 1. Cobro registrado y validado al formalizar
  if (payment !== null) {
    return roundMoney(resCredit + payment);
  }

  // 2. Reserva que cubrió el 100% de la garantía requerida (sin saldo pendiente por cobrar)
  if (resCredit > 0 && original !== null && resCredit >= original) {
    return roundMoney(original);
  }

  // 3. Reserva parcial pero sin cobro registrado de formalización
  if (resCredit > 0) {
    return roundMoney(resCredit);
  }

  // 4. Alquiler directo sin cobro registrado de garantía: dato no existe, no se inventa respaldo
  return null;
}

/** Alias para compatibilidad con código existente */
export const depositedAmountOf = resolveDepositedAmount;

export interface DepositSettlementCalculation {
  depositedAmount: number | null;
  retainedAmount: number | null;
  returnedAmount: number | null;
  isSettled: boolean;
}

/**
 * BR-DEV-GAR-002 / BR-DEV-GAR-008 / DEV-08:
 * Cálculo unificado de liquidación de garantía:
 * - Retenido y reembolso calculados sobre la base de la garantía efectivamente depositada.
 * - returnedAmount = max(depositedAmount - retainedAmount, 0)
 * - Tope por garantía depositada: el reembolso nunca supera depositedAmount.
 */
export function calculateDepositSettlement(params: {
  deposit: DepositAmountsInput | null | undefined;
  finalSettlementAmount?: unknown;
  isSettled?: boolean;
}): DepositSettlementCalculation {
  const deposited = resolveDepositedAmount(params.deposit);
  const isSettled = params.isSettled ?? (params.deposit?.status ? params.deposit.status !== 'HELD' : false);
  const rawRetained = numberOrNull(params.finalSettlementAmount);

  if (deposited === null && rawRetained === null) {
    return {
      depositedAmount: null,
      retainedAmount: null,
      returnedAmount: null,
      isSettled,
    };
  }

  const retainedAmount = rawRetained !== null ? roundMoney(rawRetained) : null;
  const returnedAmount =
    isSettled && deposited !== null && retainedAmount !== null
      ? roundMoney(Math.max(deposited - retainedAmount, 0))
      : null;

  return {
    depositedAmount: deposited,
    retainedAmount,
    returnedAmount,
    isSettled,
  };
}

export interface LiquidationBreakdown {
  guaranteeAmount: number | null;
  retainedAmount: number | null;
  refundedAmount: number | null;
  extraToCollect: number | null;
  isSettled: boolean;
}

/**
 * R4 (Alineación con web): fuente única de verdad para liquidación de garantía en expediente y devolución.
 * Maneja todos los bordes: sin garantía, retención total, cobro adicional (extraToCollect),
 * garantía ya liquidada antes de devolución (p. ej. falta grave de ampliación) y devolución aún sin cerrar (null, no 0).
 */
export function resolveLiquidationBreakdown(params: {
  depositRequired: boolean;
  deposit: DepositAmountsInput | null | undefined;
  finalSettlementAmount?: unknown;
  returnStatus?: string | null;
}): LiquidationBreakdown {
  if (!params.depositRequired) {
    return {
      guaranteeAmount: null,
      retainedAmount: null,
      refundedAmount: null,
      extraToCollect: null,
      isSettled: false,
    };
  }

  const deposited = resolveDepositedAmount(params.deposit);
  const original = numberOrNull(params.deposit?.originalAmount);
  const guaranteeAmount = deposited ?? (original !== null ? roundMoney(original) : null);

  const depositStatus = params.deposit?.status ?? null;
  const depositAlreadySettled = depositStatus !== null && depositStatus !== 'HELD';
  const returnClosedFinancially =
    params.returnStatus === 'CIERRE_FINANCIERO' || params.returnStatus === 'CERRADA';
  const isSettled = depositAlreadySettled || returnClosedFinancially;

  const rawRetained = numberOrNull(params.finalSettlementAmount);

  // Devolución aún sin cerrar y garantía todavía retenida (HELD): montos de liquidación son null (nunca 0).
  if (!isSettled) {
    return {
      guaranteeAmount,
      retainedAmount: rawRetained !== null ? roundMoney(rawRetained) : null,
      refundedAmount: null,
      extraToCollect: null,
      isSettled: false,
    };
  }

  // Garantía ya liquidada como RETAINED antes de la devolución (p. ej. falta grave de ampliación):
  // si finalSettlementAmount es null o 0, lo retenido efectivo es la garantía íntegra y lo devuelto es 0.
  let retainedAmount: number | null = rawRetained !== null ? roundMoney(rawRetained) : null;
  if (depositStatus === 'RETAINED' && (retainedAmount === null || retainedAmount === 0)) {
    retainedAmount = guaranteeAmount;
  } else if (depositStatus === 'RETURNED' && retainedAmount === null) {
    retainedAmount = 0;
  }

  if (guaranteeAmount === null || retainedAmount === null) {
    return {
      guaranteeAmount,
      retainedAmount,
      refundedAmount: null,
      extraToCollect: null,
      isSettled,
    };
  }

  const refundedAmount = roundMoney(Math.max(guaranteeAmount - retainedAmount, 0));
  const extraToCollect = roundMoney(Math.max(retainedAmount - guaranteeAmount, 0));

  return {
    guaranteeAmount,
    retainedAmount,
    refundedAmount,
    extraToCollect,
    isSettled,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Requisitos del cliente (seccion 2 del expediente)
// ---------------------------------------------------------------------------------------------------------------------

export interface FileRequirement {
  code: string;
  label: string;
  status: FileItemStatus;
  documentUrl: string | null;
}

/** Tipos de archivo de `rental_documents` que respaldan cada requisito (soporta catálogo unificado + legados). */
const DOCUMENT_TYPES_BY_REQUIREMENT: Readonly<Record<string, readonly string[]>> = {
  IDENTITY_DOCUMENT: ['DNI_FRONT', 'DNI_BACK', 'PASSPORT', 'FOREIGNER_CARD', 'DRIVER_DNI_FRONT', 'DRIVER_DNI_BACK', 'ID_DOCUMENT'],
  DRIVER_LICENSE: ['LICENSE_FRONT', 'LICENSE_BACK', 'DRIVER_LICENSE', 'LICENSE'],
  ADDRESS_PROOF: ['UTILITY_BILL', 'LODGING_PROOF', 'PROOF_OF_ADDRESS'],
};

function findUrlForRequirement(code: string, urlByDocumentType: ReadonlyMap<string, string>): string | null {
  const candidates = DOCUMENT_TYPES_BY_REQUIREMENT[code] ?? [];
  for (const type of candidates) {
    const url = urlByDocumentType.get(type);
    if (url) return url;
  }
  return null;
}

/**
 * Requisitos segun la nacionalidad (BR-CON-004, `required-documents.ts`). Pasaporte y carne de extranjeria se muestran
 * como UN requisito de identidad (basta uno, CR-08). `urlByDocumentType` trae la URL del archivo mas reciente por tipo.
 */
export function buildRequirements(input: {
  nationality: CustomerNationality;
  hasEntryDate: boolean;
  urlByDocumentType: ReadonlyMap<string, string>;
}): FileRequirement[] {
  const out: FileRequirement[] = [];
  const identityLabel =
    input.nationality === 'PERUANO' ? 'Documento de identidad (DNI)' : 'Pasaporte o carné de extranjería';
  const seen = new Set<string>();
  for (const doc of requiredDocumentsFor(input.nationality)) {
    let code: string;
    let label = doc.label;
    if (doc.code === 'DNI' || doc.code === 'PASAPORTE' || doc.code === 'CARNE_EXTRANJERIA') {
      code = 'IDENTITY_DOCUMENT';
      label = identityLabel;
    } else if (doc.code === 'LICENCIA_CONDUCIR') {
      code = 'DRIVER_LICENSE';
    } else if (doc.code === 'RECIBO_AGUA_LUZ' || doc.code === 'CONSTANCIA_HOSPEDAJE') {
      code = 'ADDRESS_PROOF';
    } else {
      code = 'ENTRY_DATE';
    }
    if (seen.has(code)) continue;
    seen.add(code);
    if (code === 'ENTRY_DATE') {
      out.push({ code, label, status: input.hasEntryDate ? 'PRESENT' : 'MISSING', documentUrl: null });
      continue;
    }
    const url = findUrlForRequirement(code, input.urlByDocumentType);
    out.push({ code, label, status: url ? 'PRESENT' : 'MISSING', documentUrl: url });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Evidencia
// ---------------------------------------------------------------------------------------------------------------------

export interface EvidenceCounts {
  photos: number;
  videos: number;
}

export function isEvidenceComplete(counts: EvidenceCounts, required: { photos: number; videos: number }): boolean {
  return counts.photos >= required.photos && counts.videos >= required.videos;
}

function evidenceDetails(counts: EvidenceCounts, required: { photos: number; videos: number }): string {
  return `${counts.photos} de ${required.photos} fotos, ${counts.videos} de ${required.videos} videos`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Panel de completitud (BR-EXP-002)
// ---------------------------------------------------------------------------------------------------------------------

export interface CompletenessInput {
  rentalStatus: string;
  requirements: readonly FileRequirement[];
  alcoholTestResult: string | null;
  notaryResult: string | null;
  notaryIdentityMode?: string | null;
  biometricVerified: boolean;
  contractSigned: boolean;
  /** Alquiler de origen Reserva (hay comprobante de reserva que esperar). */
  fromReservation: boolean;
  reservationVoucherPresent: boolean;
  /** API-1 / A3: cobro de alquiler registrado en rental_payments. */
  rentPayment?: {
    paid: boolean;
    amount: number;
    method: string;
    voucherPresent: boolean;
  } | null;
  /** false = conductor de la empresa: no hay garantia (DEC-ALQ-COMPANY-DRIVER-004). */
  depositRequired: boolean;
  deposit: {
    exists: boolean;
    paymentAmount: number | null;
    voucherPresent: boolean;
    /** Estado distinto de HELD: ya se devolvio o retuvo. */
    settled: boolean;
    /** Devolucion de la garantia: acta escaneada y voucher firmado cargados (28-dic-2026). */
    returnActPresent?: boolean;
    returnVoucherPresent?: boolean;
  } | null;
  delivery: EvidenceCounts;
  deliveryRequired: { photos: number; videos: number };
  returnInfo: (EvidenceCounts & { inspected: boolean; closed: boolean }) | null;
  returnRequired: { photos: number; videos: number };
  openIncidentsCount: number;
}

export function buildCompletenessItems(input: CompletenessInput): FileCompletenessItem[] {
  const items: FileCompletenessItem[] = [];
  const cancelled = input.rentalStatus === 'CANCELLED';
  const push = (key: string, label: string, status: FileItemStatus, details: string | null = null) =>
    items.push({ key, label, status, details });

  for (const req of input.requirements) {
    push(req.code, req.label, req.status);
  }

  push(
    'ALCOHOL_TEST',
    'Prueba de alcolímetro',
    input.alcoholTestResult ? 'PRESENT' : 'MISSING',
    input.alcoholTestResult ? `Resultado: ${input.alcoholTestResult}` : null,
  );

  if (input.notaryIdentityMode === 'RENIEC') {
    push('NOTARY_BIOMETRIC', 'Verificación biométrica de notaría', 'NOT_APPLICABLE', 'Verificación realizada en modalidad RENIEC');
  } else if (input.biometricVerified) {
    push('NOTARY_BIOMETRIC', 'Verificación biométrica de notaría', 'PRESENT');
  } else if (input.notaryIdentityMode === 'NOTARY' || input.notaryResult === 'THIRD_PATH_ELIGIBLE') {
    push('NOTARY_BIOMETRIC', 'Verificación biométrica de notaría', 'MISSING');
  } else {
    push('NOTARY_BIOMETRIC', 'Verificación biométrica de notaría', 'NOT_APPLICABLE', 'Solo aplica en modalidad notarial');
  }

  push('CONTRACT', 'Contrato firmado', input.contractSigned ? 'PRESENT' : 'MISSING');

  if (input.fromReservation) {
    push('RESERVATION_PAYMENT_VOUCHER', 'Comprobante de pago de la reserva', input.reservationVoucherPresent ? 'PRESENT' : 'MISSING');
  } else {
    push('RESERVATION_PAYMENT_VOUCHER', 'Comprobante de pago de la reserva', 'NOT_APPLICABLE', 'Alquiler directo, sin reserva');
  }

  if (input.rentPayment?.paid) {
    push(
      'RENTAL_PAYMENT_VOUCHER',
      'Comprobante de pago del alquiler',
      'PRESENT',
      `Cobro registrado (${input.rentPayment.method}) por ${input.rentPayment.amount.toFixed(2)}`,
    );
  } else {
    push(
      'RENTAL_PAYMENT_VOUCHER',
      'Comprobante de pago del alquiler',
      'NOT_APPLICABLE',
      'Sin cobro de alquiler registrado en el expediente',
    );
  }

  // Garantia (SC-EXP-001.03: con conductor de la empresa no hay garantia -> No aplica).
  if (!input.depositRequired) {
    const detail = 'Alquiler con conductor de la empresa: sin garantía';
    push('DEPOSIT_PAYMENT_VOUCHER', 'Comprobante de pago de la garantía', 'NOT_APPLICABLE', detail);
    push('DEPOSIT_SETTLEMENT', 'Devolución o retención de la garantía', 'NOT_APPLICABLE', detail);
  } else {
    const dep = input.deposit;
    if (!dep || !dep.exists) {
      push('DEPOSIT_PAYMENT_VOUCHER', 'Comprobante de pago de la garantía', 'MISSING', 'La garantía aún no se registra');
      push('DEPOSIT_SETTLEMENT', 'Devolución o retención de la garantía', cancelled ? 'NOT_APPLICABLE' : 'MISSING');
    } else {
      if (dep.paymentAmount !== null && dep.paymentAmount > 0) {
        push('DEPOSIT_PAYMENT_VOUCHER', 'Comprobante de pago de la garantía', dep.voucherPresent ? 'PRESENT' : 'MISSING');
      } else {
        push(
          'DEPOSIT_PAYMENT_VOUCHER',
          'Comprobante de pago de la garantía',
          'NOT_APPLICABLE',
          'La garantía quedó cubierta con el pago de la reserva',
        );
      }
      push('DEPOSIT_SETTLEMENT', 'Devolución o retención de la garantía', dep.settled ? 'PRESENT' : 'MISSING');
      // Acta y voucher de devolucion: el voucher es siempre obligatorio, pero solo se exige cuando la garantia ya se liquido.
      const returnDocsDetail = 'Se exige al liquidar la garantía';
      push(
        'DEPOSIT_RETURN_ACT',
        'Acta de devolución de la garantía',
        dep.settled ? (dep.returnActPresent ? 'PRESENT' : 'MISSING') : 'NOT_APPLICABLE',
        dep.settled ? null : returnDocsDetail,
      );
      push(
        'DEPOSIT_RETURN_VOUCHER',
        'Voucher de devolución de la garantía firmado',
        dep.settled ? (dep.returnVoucherPresent ? 'PRESENT' : 'MISSING') : 'NOT_APPLICABLE',
        dep.settled ? null : returnDocsDetail,
      );
    }
  }

  // Entrega y devolucion (un alquiler cancelado antes de la entrega nunca las tendra).
  if (cancelled) {
    const detail = 'Alquiler cancelado antes de la entrega';
    push('DELIVERY_EVIDENCE', 'Evidencia de la inspección de entrega', 'NOT_APPLICABLE', detail);
    push('RETURN_INSPECTION', 'Inspección de devolución', 'NOT_APPLICABLE', detail);
    push('RETURN_EVIDENCE', 'Evidencia de la inspección de devolución', 'NOT_APPLICABLE', detail);
    push('RETURN_CLOSURE', 'Cierre de la devolución', 'NOT_APPLICABLE', detail);
  } else {
    push(
      'DELIVERY_EVIDENCE',
      'Evidencia de la inspección de entrega',
      isEvidenceComplete(input.delivery, input.deliveryRequired) ? 'PRESENT' : 'MISSING',
      evidenceDetails(input.delivery, input.deliveryRequired),
    );
    const ret = input.returnInfo;
    push('RETURN_INSPECTION', 'Inspección de devolución', ret?.inspected ? 'PRESENT' : 'MISSING');
    push(
      'RETURN_EVIDENCE',
      'Evidencia de la inspección de devolución',
      ret && isEvidenceComplete(ret, input.returnRequired) ? 'PRESENT' : 'MISSING',
      evidenceDetails(ret ?? { photos: 0, videos: 0 }, input.returnRequired),
    );
    push('RETURN_CLOSURE', 'Cierre de la devolución', ret?.closed ? 'PRESENT' : 'MISSING');
  }

  push(
    'INCIDENTS_CLOSED',
    'Incidencias resueltas',
    input.openIncidentsCount === 0 ? 'PRESENT' : 'MISSING',
    input.openIncidentsCount === 0 ? null : `${input.openIncidentsCount} incidencia(s) abierta(s)`,
  );

  return items;
}

export interface FileCompletenessSummary {
  presentCount: number;
  requiredCount: number;
  percentage: number;
  items: FileCompletenessItem[];
}

/** "X de Y": Y = elementos que aplican (sin "No aplica"); X = los presentes. percentage en 0..1 con 2 decimales. */
export function summarizeCompleteness(items: FileCompletenessItem[]): FileCompletenessSummary {
  const applicable = items.filter((i) => i.status !== 'NOT_APPLICABLE');
  const present = applicable.filter((i) => i.status === 'PRESENT');
  const percentage = applicable.length === 0 ? 0 : Math.round((present.length / applicable.length) * 100) / 100;
  return { presentCount: present.length, requiredCount: applicable.length, percentage, items };
}
