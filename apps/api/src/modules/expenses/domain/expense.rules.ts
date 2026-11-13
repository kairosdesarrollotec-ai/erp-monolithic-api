import { limaTodayString } from '../../../common/time/lima-time';
import {
  EXPENSE_VOID_REASON_MIN_LENGTH,
  ExpenseCategoryGroup,
} from './expense.types';
import {
  ExpenseAlreadyVoidedError,
  ExpenseCategoryInactiveError,
  ExpenseFutureDateError,
  ExpenseInvalidAmountError,
  ExpenseRequiredVehicleMissingError,
  ExpenseVoidReasonInvalidError,
  ExpenseVoucherRequiredError,
} from './expense-errors';

/**
 * BR-GAS-002: El monto es mayor que cero, en soles (PEN).
 */
export function assertValidExpenseAmount(amount: number): void {
  if (typeof amount !== 'number' || Number.isNaN(amount) || amount <= 0) {
    throw new ExpenseInvalidAmountError();
  }
}

/**
 * BR-GAS-003: La fecha del gasto no puede ser futura (día de Lima).
 * @param expenseDate Fecha calendario 'YYYY-MM-DD'
 * @param now Instante de referencia (por defecto ahora)
 */
export function assertExpenseDateNotFuture(expenseDate: string, now: Date = new Date()): void {
  const todayLima = limaTodayString(now);
  if (expenseDate > todayLima) {
    throw new ExpenseFutureDateError(expenseDate, todayLima);
  }
}

/**
 * BR-GAS-004: El comprobante o voucher es obligatorio (UUID).
 */
export function assertExpenseVoucherProvided(voucherDocumentId?: string | null): void {
  if (!voucherDocumentId || voucherDocumentId.trim() === '') {
    throw new ExpenseVoucherRequiredError();
  }
}

/**
 * BR-GAS-005: Las categorías del grupo «Mantenimiento de vehículos» exigen elegir el vehículo.
 */
export function assertExpenseVehicleIfRequired(
  category: { group: ExpenseCategoryGroup; requiresVehicle: boolean },
  vehicleId?: string | null,
): void {
  const requiresVehicle = category.requiresVehicle || category.group === 'MANTENIMIENTO_VEHICULO';
  if (requiresVehicle && (!vehicleId || vehicleId.trim() === '')) {
    throw new ExpenseRequiredVehicleMissingError();
  }
}

/**
 * BR-GAS-008: No se pueden registrar gastos en categorías inactivas.
 */
export function assertCategoryActive(category: { active: boolean; name: string }): void {
  if (!category.active) {
    throw new ExpenseCategoryInactiveError(category.name);
  }
}

/**
 * BR-GAS-006: Anular gasto con motivo de al menos 5 caracteres.
 */
export function assertCanVoidExpense(
  currentStatus: string,
  reason: string,
): void {
  if (currentStatus === 'VOIDED') {
    throw new ExpenseAlreadyVoidedError();
  }
  if (!reason || reason.trim().length < EXPENSE_VOID_REASON_MIN_LENGTH) {
    throw new ExpenseVoidReasonInvalidError();
  }
}
