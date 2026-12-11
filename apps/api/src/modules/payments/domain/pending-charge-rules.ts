/**
 * C5 Ronda 4 (11-dic-2026): catálogo en español de conceptos y estados de cargos pendientes
 * generados en devoluciones (sin garantía o saldo que excede la garantía).
 */
export const PENDING_CHARGE_CONCEPT_LABELS: Readonly<Record<string, string>> = {
  MULTA_COMBUSTIBLE: 'Multa de combustible',
  DANOS: 'Daños',
  DAÑOS: 'Daños',
  RETRASO: 'Retraso',
  PARALIZACION: 'Paralización',
  EXCEDENTE_GARANTIA: 'Saldo tras retención de garantía',
};

export const PENDING_CHARGE_PAYMENT_METHODS = [
  'EFECTIVO',
  'TRANSFERENCIA',
  'YAPE',
  'PLIN',
  'TARJETA',
  'DEPOSITO',
] as const;

export type PendingChargePaymentMethod = (typeof PENDING_CHARGE_PAYMENT_METHODS)[number];

export function formatPendingChargeConcept(concept: string | null | undefined): string {
  if (!concept) return 'Cargo adicional';
  const normalized = concept.trim().toUpperCase();
  return PENDING_CHARGE_CONCEPT_LABELS[normalized] ?? 'Cargo adicional';
}

export function roundMoney2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
