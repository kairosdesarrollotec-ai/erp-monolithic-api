import { RentalStatus } from './rental-status';
import { RentalStateConflictError, RentalAlreadyActiveError } from './rental-errors';
import { BadRequestException } from '@nestjs/common';

/**
 * T9: Estados pre-formalización donde volver y re-guardar los pasos 1 a 3 es libre.
 */
export const STEP1_ALLOWED_STATUSES: readonly RentalStatus[] = [
  'DRAFT',
  'VALIDATION',
  'NOTARY_EVALUATION',
  'CONTRACTING',
];

export const STEP2_ALLOWED_STATUSES: readonly RentalStatus[] = [
  'VALIDATION',
  'NOTARY_EVALUATION',
  'CONTRACTING',
];

export const STEP3_ALLOWED_STATUSES: readonly RentalStatus[] = [
  'NOTARY_EVALUATION',
  'CONTRACTING',
];

/**
 * Valida si el estado actual permite ejecutar o re-guardar el paso indicado.
 * - En ACTIVE (o posterior): bloquea con 422 RENTAL_ALREADY_ACTIVE.
 * - En PENDING_DELIVERY: bloquea porque exige el comando explícito de reapertura autorizado por Gerencia.
 * - En otros estados no permitidos: lanza RentalStateConflictError.
 */
export function assertStepStatusAllowed(
  status: RentalStatus | string,
  allowedStatuses: readonly string[],
  actionName: string,
): void {
  if (status === 'ACTIVE' || status === 'RETURNED' || status === 'COMPLETED') {
    throw new RentalAlreadyActiveError();
  }
  if (!allowedStatuses.includes(status)) {
    throw new RentalStateConflictError(actionName, status as RentalStatus);
  }
}

export interface CriticalChangeEvaluationInput {
  currentParties?: Array<{ customerId: string; role: string }>;
  newPartyCustomerId?: string;
  previousAlcoholResult?: string | null;
  newAlcoholResult?: string;
  previousNotaryResult?: string | null;
  newNotaryResult?: string;
  previousReniecVerified?: boolean | null;
  newReniecVerified?: boolean;
}

export interface StepRevalidationFlags {
  validationRequiresRecheck: boolean;
  notaryRequiresRecheck: boolean;
  contractRequiresRecheck: boolean;
}

/**
 * Evalúa cambios críticos al re-guardar pasos pre-formalización:
 * - Cambio de conductor/titular (paso 1): invalida validación, notaría y contrato.
 * - Cambio en resultado de alcoholímetro (paso 2): invalida notaría y contrato.
 * - Cambio en resultado notarial o verificación RENIEC (paso 3): invalida contrato.
 */
export function evaluateStepReversionCriticalChanges(
  input: CriticalChangeEvaluationInput,
  currentFlags?: Partial<StepRevalidationFlags>,
): StepRevalidationFlags {
  const flags: StepRevalidationFlags = {
    validationRequiresRecheck: currentFlags?.validationRequiresRecheck ?? false,
    notaryRequiresRecheck: currentFlags?.notaryRequiresRecheck ?? false,
    contractRequiresRecheck: currentFlags?.contractRequiresRecheck ?? false,
  };

  // 1. Cambio de conductor o parte
  if (
    input.newPartyCustomerId &&
    input.currentParties &&
    !input.currentParties.some((p) => p.customerId === input.newPartyCustomerId && p.role === 'DRIVER')
  ) {
    flags.validationRequiresRecheck = true;
    flags.notaryRequiresRecheck = true;
    flags.contractRequiresRecheck = true;
  }

  // 2. Cambio en resultado de alcoholímetro
  if (
    input.newAlcoholResult &&
    input.previousAlcoholResult &&
    input.newAlcoholResult !== input.previousAlcoholResult
  ) {
    flags.notaryRequiresRecheck = true;
    flags.contractRequiresRecheck = true;
  }

  // 3. Cambio en evaluación notarial o RENIEC
  if (
    (input.newNotaryResult && input.previousNotaryResult && input.newNotaryResult !== input.previousNotaryResult) ||
    (input.newReniecVerified !== undefined &&
      input.previousReniecVerified !== null &&
      input.previousReniecVerified !== undefined &&
      input.newReniecVerified !== input.previousReniecVerified)
  ) {
    flags.contractRequiresRecheck = true;
  }

  return flags;
}

/**
 * Valida la autorización y precondiciones de reapertura (PENDING_DELIVERY -> CONTRACTING).
 */
export function assertReopenContractingAllowed(
  status: RentalStatus | string,
  reason: string | undefined | null,
): void {
  if (status === 'ACTIVE' || status === 'RETURNED' || status === 'COMPLETED') {
    throw new RentalAlreadyActiveError();
  }
  if (status !== 'PENDING_DELIVERY') {
    throw new RentalStateConflictError('reabrir formalización en', status as RentalStatus);
  }
  if (!reason || reason.trim().length < 5) {
    throw new BadRequestException({
      code: 'REASON_REQUIRED',
      detail: 'Debe ingresar un motivo de reapertura de al menos 5 caracteres.',
    });
  }
}
