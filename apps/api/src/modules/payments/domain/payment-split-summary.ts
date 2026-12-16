/**
 * 16-dic-2026 (hallazgo de la prueba punta a punta): el listado de Pagos recibidos mostraba un pago dividido como una
 * sola fila con el primer medio y el monto total. Esta función arma el texto «Pago dividido: Yape S/ 200.00 + Efectivo S/ 100.00»
 * a partir del total, el primer medio y la segunda parte guardada en `payment_split`.
 */
const METHOD_LABELS: Record<string, string> = {
  TRANSFERENCIA: 'Transferencia',
  DEPOSITO: 'Depósito',
  PLIN: 'Plin',
  YAPE: 'Yape',
  EFECTIVO: 'Efectivo',
  POS: 'POS (tarjeta)',
};

function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? method;
}

function money(cents: number, currency: string): string {
  const symbol = currency === 'PEN' ? 'S/' : currency;
  return `${symbol} ${(cents / 100).toFixed(2)}`;
}

/** Devuelve null si el pago no es dividido o el registro no permite reconstruir las dos partes. */
export function formatPaymentSplitSummary(
  totalAmount: number,
  currency: string,
  primaryMethod: string | null,
  split: unknown,
): string | null {
  if (!primaryMethod || !split || typeof split !== 'object') return null;
  const { amount, method } = split as { amount?: unknown; method?: unknown };
  if (typeof method !== 'string') return null;
  const secondCents = Math.round(Number(amount) * 100);
  const totalCents = Math.round(totalAmount * 100);
  if (!Number.isFinite(secondCents) || secondCents <= 0 || secondCents >= totalCents) return null;
  return `Pago dividido: ${methodLabel(primaryMethod)} ${money(totalCents - secondCents, currency)} + ${methodLabel(method)} ${money(secondCents, currency)}`;
}
