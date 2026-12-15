import type { NotaryResult } from './notary-result';
import { fromCents, toCents } from './reservation-credit';

export interface GuaranteeMultiplierOptions {
  /** Quien aprobó la excepción notarial (Gerencia). Obligatorio para duplicar en policyVersion >= 3. */
  approvedBy?: string | null;
  /**
   * Versión de política notarial guardada.
   * - policyVersion < 3 (alquileres históricos anteriores al Bloque F): conserva el x2 sin recalcular.
   * - policyVersion >= 3 (Bloque F): DOUBLE_DEPOSIT solo multiplica por 2 cuando existe autorización de Gerencia (`approvedBy`).
   */
  policyVersion?: number | null;
}

/**
 * Bloque F (15-dic-2026) + Russbel 22-oct-2026:
 * - La garantía exigida sale de la tarifa de Flota (`Vehicle.depositMinimum`).
 * - Se duplica (x2) ÚNICAMENTE cuando `result === 'DOUBLE_DEPOSIT'` y (en política v3+) cuenta con
 *   autorización de Gerencia (`approvedBy`).
 * - Los alquileres históricos con `policyVersion < 3` conservan su multiplicador previo sin recalcularse.
 * - `MANDATORY`, `NOTARY_STANDARD`, `THIRD_PATH_ELIGIBLE` y `MANUAL_REVIEW` usan garantía estándar (x1).
 */
export function depositMultiplierFor(
  result: NotaryResult | null | undefined,
  options?: GuaranteeMultiplierOptions,
): 1 | 2 {
  if (result !== 'DOUBLE_DEPOSIT') return 1;
  const policyVersion = options?.policyVersion;
  if (policyVersion != null && policyVersion >= 3) {
    return options?.approvedBy ? 2 : 1;
  }
  return 2;
}

export interface RequiredGuarantee {
  baseAmount: string;
  multiplier: 1 | 2;
  amount: string;
}

/** null si el vehículo no tiene garantía definida en Flota (no hay tope que validar). */
export function requiredGuarantee(
  depositMinimum: number | string | null | undefined,
  result: NotaryResult | null | undefined,
  options?: GuaranteeMultiplierOptions,
): RequiredGuarantee | null {
  if (depositMinimum == null) return null;
  const baseCents = toCents(depositMinimum);
  const multiplier = depositMultiplierFor(result, options);
  return { baseAmount: fromCents(baseCents), multiplier, amount: fromCents(baseCents * multiplier) };
}
