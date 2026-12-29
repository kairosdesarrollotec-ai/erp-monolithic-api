/**
 * Devolucion de la garantia (28-dic-2026): el voucher de devolucion firmado es SIEMPRE obligatorio al liquidar la
 * garantia. La regla de cierre queda detras de la variable de entorno DEPOSIT_RETURN_VOUCHER_REQUIRED (apagada por
 * defecto) para no frenar los alquileres abiertos hasta que se decida activarla. El acta de deslinde nunca bloquea.
 */
export const DEPOSIT_RETURN_VOUCHER_DOCUMENT_TYPE = 'DEPOSIT_RETURN_VOUCHER';

export function isDepositReturnVoucherRequired(): boolean {
  const raw = process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
  return raw !== undefined && ['1', 'true', 'si', 'sí', 'yes'].includes(raw.trim().toLowerCase());
}

export function hasDepositReturnVoucher(documents: ReadonlyArray<{ documentType: string }>): boolean {
  return documents.some((d) => d.documentType === DEPOSIT_RETURN_VOUCHER_DOCUMENT_TYPE);
}
