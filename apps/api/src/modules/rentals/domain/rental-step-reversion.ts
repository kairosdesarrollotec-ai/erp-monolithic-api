import { RentalStatus } from './rental-status';
import { RentalStateConflictError } from './rental-errors';

/**
 * T9: Estados pre-entrega donde es posible volver a pasos anteriores y re-guardar
 * sin perder lo cargado (libre hasta confirmar entrega).
 */
export const STEP1_ALLOWED_STATUSES = [
  'DRAFT',
  'VALIDATION',
  'NOTARY_EVALUATION',
  'CONTRACTING',
  'PENDING_DELIVERY',
] as const;

export const STEP2_ALLOWED_STATUSES = [
  'VALIDATION',
  'NOTARY_EVALUATION',
  'CONTRACTING',
  'PENDING_DELIVERY',
] as const;

export const STEP3_ALLOWED_STATUSES = [
  'NOTARY_EVALUATION',
  'CONTRACTING',
  'PENDING_DELIVERY',
] as const;

export function assertStepStatusAllowed(status: RentalStatus | string, allowedStatuses: readonly string[], actionName: string): void {
  if (!allowedStatuses.includes(status)) {
    throw new RentalStateConflictError(actionName, status as RentalStatus);
  }
}
