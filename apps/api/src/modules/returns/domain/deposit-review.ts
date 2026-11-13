import { roundMoney } from './return-rules';

/**
 * Duodécima tanda - Bloque D (Revisión previa de garantía, BR-DEV-GAR-001..008).
 * Reglas puras: sin acceso a datos, sin reloj implícito.
 */

export const MANUAL_CHECK_KEYS = ['FUEL', 'LATE_RETURN', 'CLEANING', 'TIRE', 'OTHER'] as const;
export type ManualCheckKey = (typeof MANUAL_CHECK_KEYS)[number];

export const MANUAL_CHECK_LABELS: Readonly<Record<ManualCheckKey, string>> = {
  FUEL: 'Combustible',
  LATE_RETURN: 'Retraso en la devolución',
  CLEANING: 'Limpieza',
  TIRE: 'Llanta',
  OTHER: 'Otros',
};

export type ManualCheckStatus = 'PENDING' | 'APPLIES' | 'NOT_APPLIES';

export const MANUAL_DEDUCTION_TYPES = ['LIMPIEZA', 'LLANTA', 'OTROS'] as const;
export type ManualDeductionType = (typeof MANUAL_DEDUCTION_TYPES)[number];

/** Puntos manuales que, si "Aplican", exigen al menos una deducción registrada del tipo correspondiente (BR-DEV-GAR-006). */
export const DEDUCTION_TYPE_BY_CHECK: Readonly<Partial<Record<ManualCheckKey, ManualDeductionType>>> = {
  CLEANING: 'LIMPIEZA',
  TIRE: 'LLANTA',
  OTHER: 'OTROS',
};

/** BR-DEV-GAR-007: plazo para resolver la garantía = 24 horas naturales desde la recepción. */
export const DEPOSIT_REVIEW_DEADLINE_HOURS = 24;

export interface ManualAnswer {
  checkKey: ManualCheckKey;
  applies: boolean;
  amount?: number | null;
  reason?: string | null;
}

export interface AutomaticChecks {
  receptionComplete: boolean;
  receiptsValidated: boolean;
  evidenceComplete: boolean;
  noOpenIncidents: boolean;
  damagesResolved: boolean;
}

export function allAutomaticChecksPassed(checks: AutomaticChecks): boolean {
  return (
    checks.receptionComplete &&
    checks.receiptsValidated &&
    checks.evidenceComplete &&
    checks.noOpenIncidents &&
    checks.damagesResolved
  );
}

/** Convierte el JSON persistido (`manual_answers`) en respuestas tipadas; descarta lo que no sea válido. */
export function parseManualAnswers(raw: unknown): ManualAnswer[] {
  if (!Array.isArray(raw)) return [];
  const out: ManualAnswer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { checkKey, applies, amount, reason } = item as Record<string, unknown>;
    if (!MANUAL_CHECK_KEYS.includes(checkKey as ManualCheckKey) || typeof applies !== 'boolean') continue;
    out.push({
      checkKey: checkKey as ManualCheckKey,
      applies,
      amount: typeof amount === 'number' ? amount : null,
      reason: typeof reason === 'string' ? reason : null,
    });
  }
  return out;
}

/** Claves de puntos manuales sin responder en la lista dada. */
export function missingManualAnswers(answers: readonly ManualAnswer[]): ManualCheckKey[] {
  const seen = new Set(answers.map((a) => a.checkKey));
  return MANUAL_CHECK_KEYS.filter((k) => !seen.has(k));
}

export function hasDuplicateAnswers(answers: readonly ManualAnswer[]): boolean {
  return new Set(answers.map((a) => a.checkKey)).size !== answers.length;
}

/**
 * BR-DEV-GAR-006: puntos manuales marcados "Aplica" (limpieza, llanta, otros) sin una deducción registrada del tipo correspondiente.
 * Combustible y retraso siguen su flujo actual (multa y cargo), por lo que no exigen deducción manual.
 */
export function checksMissingDeduction(answers: readonly ManualAnswer[], deductionTypes: readonly string[]): ManualCheckKey[] {
  const registered = new Set(deductionTypes);
  const missing: ManualCheckKey[] = [];
  for (const answer of answers) {
    const needed = DEDUCTION_TYPE_BY_CHECK[answer.checkKey];
    if (answer.applies && needed && !registered.has(needed)) missing.push(answer.checkKey);
  }
  return missing;
}

export function manualCheckStatus(answers: readonly ManualAnswer[], key: ManualCheckKey): ManualCheckStatus {
  const answer = answers.find((a) => a.checkKey === key);
  if (!answer) return 'PENDING';
  return answer.applies ? 'APPLIES' : 'NOT_APPLIES';
}

export function depositReviewDeadline(receivedAt: Date): Date {
  return new Date(receivedAt.getTime() + DEPOSIT_REVIEW_DEADLINE_HOURS * 3_600_000);
}

/**
 * BR-DEV-GAR-007: horas restantes del plazo de 24 h naturales desde la recepción (piso en 0).
 * null si todavía no se recibió el vehículo.
 */
export function remainingDepositReviewHours(receivedAt: Date | null, now: Date): number | null {
  if (!receivedAt) return null;
  const remainingMs = depositReviewDeadline(receivedAt).getTime() - now.getTime();
  return roundMoney(Math.max(remainingMs, 0) / 3_600_000);
}

export interface DepositAmountsSummary {
  /** Garantía pactada en el contrato (original_amount). */
  contractAmount: number;
  /** Garantía efectivamente depositada y validada (BR-DEV-GAR-001); 0 si no hay cobro registrado. */
  depositedAmount: number;
  /** Combustible + retraso + paralización + deducciones manuales. */
  totalDeductionsAmount: number;
}

/**
 * BR-DEV-GAR-002 / 008: faltante de garantía, reembolso sugerido y retenido.
 * - El reembolso sugerido nunca supera lo depositado ni baja de 0.
 * - retenido = depositado - reembolso, de modo que reembolso + retenido = depositado.
 */
export function summarizeDeposit(input: DepositAmountsSummary): {
  depositShortfall: number;
  suggestedRefundAmount: number;
  retainedAmount: number;
} {
  const deposited = roundMoney(Math.max(input.depositedAmount, 0));
  const contract = roundMoney(Math.max(input.contractAmount, 0));
  const deductions = roundMoney(Math.max(input.totalDeductionsAmount, 0));
  const refund = roundMoney(Math.min(Math.max(deposited - deductions, 0), deposited));
  return {
    depositShortfall: roundMoney(Math.max(contract - deposited, 0)),
    suggestedRefundAmount: refund,
    retainedAmount: roundMoney(deposited - refund),
  };
}
