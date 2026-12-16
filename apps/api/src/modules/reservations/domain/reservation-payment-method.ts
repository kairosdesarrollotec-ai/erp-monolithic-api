/**
 * Decision 8 (Russbel 22-oct-2026): medios de pago aceptados para el pago de la reserva y de la garantia del alquiler
 * (BR-ALQ-011). Se verifican con el envio del comprobante.
 */
export const PAYMENT_METHODS = ['TRANSFERENCIA', 'DEPOSITO', 'PLIN', 'YAPE', 'EFECTIVO', 'POS'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface PaymentProofInput {
  method: PaymentMethod;
  /** Nº de operacion (o nº de recibo si el pago es en EFECTIVO). */
  operationNumber?: string;
  payerName: string;
  /** Id del documento comprobante subido (reserva: ReservationDocument PAYMENT_VOUCHER; alquiler: RentalDocument PAYMENT_VOUCHER). */
  voucherDocumentId?: string;
}

/**
 * Regla propuesta (22-oct-2026, PROPUESTO): comprobante obligatorio para todos los metodos; en EFECTIVO basta el nº de
 * recibo o el comprobante. Devuelve los datos faltantes (vacio = completo).
 */
export function missingPaymentProof(input: PaymentProofInput): string[] {
  const hasOperation = !!input.operationNumber && input.operationNumber.trim().length > 0;
  const hasVoucher = !!input.voucherDocumentId;
  if (input.method === 'EFECTIVO') {
    return hasOperation || hasVoucher ? [] : ['operationNumber (nº de recibo) o voucherDocumentId'];
  }
  const missing: string[] = [];
  if (!hasOperation) missing.push('operationNumber');
  if (!hasVoucher) missing.push('voucherDocumentId');
  return missing;
}

/**
 * 16-dic-2026 (reunion Fiorella): pago dividido. Un mismo pago puede registrarse con dos medios de pago; el monto total
 * (primera parte + segunda parte) debe ser igual al monto requerido. La segunda parte se guarda en `payment_split`.
 */
export interface SecondaryPaymentInput {
  /** Monto de la segunda parte ("100.00"). Debe ser > 0 y menor que el total. */
  amount: string;
  method: PaymentMethod;
  operationNumber?: string;
  voucherDocumentId?: string;
}

export interface PaymentSplitRecord {
  amount: string;
  method: PaymentMethod;
  operationNumber: string | null;
  voucherDocumentId: string | null;
}

export type SplitPaymentIssue = 'SECOND_AMOUNT_INVALID' | 'SECOND_NOT_BELOW_TOTAL' | 'SAME_OPERATION_NUMBER';

/**
 * Valida la segunda parte del pago dividido contra el total. Devuelve null si es valida, o el motivo del rechazo.
 * `totalAmount` y `secondary.amount` en formato decimal ("800.00"); `primaryOperationNumber` evita registrar dos veces el mismo comprobante.
 */
export function validateSecondaryPayment(
  totalAmount: string,
  secondary: SecondaryPaymentInput,
  primary: { method: PaymentMethod; operationNumber?: string },
): SplitPaymentIssue | null {
  const totalCents = Math.round(Number(totalAmount) * 100);
  const secondCents = Math.round(Number(secondary.amount) * 100);
  if (!Number.isFinite(secondCents) || secondCents <= 0) return 'SECOND_AMOUNT_INVALID';
  if (secondCents >= totalCents) return 'SECOND_NOT_BELOW_TOTAL';
  const op1 = primary.operationNumber?.trim();
  const op2 = secondary.operationNumber?.trim();
  if (op1 && op2 && op1 === op2 && primary.method === secondary.method) return 'SAME_OPERATION_NUMBER';
  return null;
}

export function toPaymentSplitRecord(secondary: SecondaryPaymentInput): PaymentSplitRecord {
  return {
    amount: (Math.round(Number(secondary.amount) * 100) / 100).toFixed(2),
    method: secondary.method,
    operationNumber: secondary.operationNumber?.trim() || null,
    voucherDocumentId: secondary.voucherDocumentId ?? null,
  };
}
