import {
  assertCategoryActive,
  assertCanVoidExpense,
  assertExpenseDateNotFuture,
  assertExpenseVehicleIfRequired,
  assertExpenseVoucherProvided,
  assertValidExpenseAmount,
} from './expense.rules';
import {
  ExpenseAlreadyVoidedError,
  ExpenseCategoryInactiveError,
  ExpenseFutureDateError,
  ExpenseInvalidAmountError,
  ExpenseRequiredVehicleMissingError,
  ExpenseVoidReasonInvalidError,
  ExpenseVoucherRequiredError,
} from './expense-errors';

describe('expense.rules (BR-GAS-001..011)', () => {
  describe('assertValidExpenseAmount (BR-GAS-002)', () => {
    it('acepta montos mayores a cero', () => {
      expect(() => assertValidExpenseAmount(0.01)).not.toThrow();
      expect(() => assertValidExpenseAmount(180.5)).not.toThrow();
      expect(() => assertValidExpenseAmount(5000)).not.toThrow();
    });

    it('rechaza cero, negativos o NaN', () => {
      expect(() => assertValidExpenseAmount(0)).toThrow(ExpenseInvalidAmountError);
      expect(() => assertValidExpenseAmount(-10)).toThrow(ExpenseInvalidAmountError);
      expect(() => assertValidExpenseAmount(Number.NaN)).toThrow(ExpenseInvalidAmountError);
    });
  });

  describe('assertExpenseDateNotFuture (BR-GAS-003)', () => {
    // 2026-11-03 15:00 UTC = 2026-11-03 10:00 Lima
    const nowLima = new Date('2026-11-03T15:00:00.000Z');

    it('acepta fecha de hoy en Lima', () => {
      expect(() => assertExpenseDateNotFuture('2026-11-03', nowLima)).not.toThrow();
    });

    it('acepta fecha pasada', () => {
      expect(() => assertExpenseDateNotFuture('2026-10-15', nowLima)).not.toThrow();
    });

    it('rechaza fecha posterior a hoy en Lima', () => {
      expect(() => assertExpenseDateNotFuture('2026-11-04', nowLima)).toThrow(ExpenseFutureDateError);
    });
  });

  describe('assertExpenseVoucherProvided (BR-GAS-004)', () => {
    it('acepta UUID no vacío', () => {
      expect(() => assertExpenseVoucherProvided('550e8400-e29b-41d4-a716-446655440000')).not.toThrow();
    });

    it('rechaza undefined, null o cadena vacía', () => {
      expect(() => assertExpenseVoucherProvided(undefined)).toThrow(ExpenseVoucherRequiredError);
      expect(() => assertExpenseVoucherProvided(null)).toThrow(ExpenseVoucherRequiredError);
      expect(() => assertExpenseVoucherProvided('   ')).toThrow(ExpenseVoucherRequiredError);
    });
  });

  describe('assertExpenseVehicleIfRequired (BR-GAS-005)', () => {
    it('exige vehículo si group es MANTENIMIENTO_VEHICULO aunque requiresVehicle sea false', () => {
      expect(() =>
        assertExpenseVehicleIfRequired({ group: 'MANTENIMIENTO_VEHICULO', requiresVehicle: false }, null),
      ).toThrow(ExpenseRequiredVehicleMissingError);
      expect(() =>
        assertExpenseVehicleIfRequired({ group: 'MANTENIMIENTO_VEHICULO', requiresVehicle: false }, 'veh-1'),
      ).not.toThrow();
    });

    it('exige vehículo si requiresVehicle es true aunque group sea OTROS', () => {
      expect(() =>
        assertExpenseVehicleIfRequired({ group: 'OTROS', requiresVehicle: true }, null),
      ).toThrow(ExpenseRequiredVehicleMissingError);
      expect(() =>
        assertExpenseVehicleIfRequired({ group: 'OTROS', requiresVehicle: true }, 'veh-2'),
      ).not.toThrow();
    });

    it('permite vehículo opcional si no es mantenimiento y requiresVehicle es false', () => {
      expect(() =>
        assertExpenseVehicleIfRequired({ group: 'SERVICIOS_BASICOS', requiresVehicle: false }, null),
      ).not.toThrow();
      expect(() =>
        assertExpenseVehicleIfRequired({ group: 'SERVICIOS_BASICOS', requiresVehicle: false }, 'veh-3'),
      ).not.toThrow();
    });
  });

  describe('assertCategoryActive (BR-GAS-008)', () => {
    it('acepta categoría activa', () => {
      expect(() => assertCategoryActive({ active: true, name: 'Luz' })).not.toThrow();
    });

    it('rechaza categoría inactiva', () => {
      expect(() => assertCategoryActive({ active: false, name: 'Luz Antigua' })).toThrow(
        ExpenseCategoryInactiveError,
      );
    });
  });

  describe('assertCanVoidExpense (BR-GAS-006)', () => {
    it('acepta anular gasto ACTIVE con motivo >= 5 caracteres', () => {
      expect(() => assertCanVoidExpense('ACTIVE', 'Error en el monto ingresado')).not.toThrow();
      expect(() => assertCanVoidExpense('ACTIVE', '12345')).not.toThrow();
    });

    it('rechaza si ya está VOIDED (409)', () => {
      expect(() => assertCanVoidExpense('VOIDED', 'Otro motivo')).toThrow(ExpenseAlreadyVoidedError);
    });

    it('rechaza motivo de menos de 5 caracteres (400)', () => {
      expect(() => assertCanVoidExpense('ACTIVE', 'abcd')).toThrow(ExpenseVoidReasonInvalidError);
      expect(() => assertCanVoidExpense('ACTIVE', '   ')).toThrow(ExpenseVoidReasonInvalidError);
      expect(() => assertCanVoidExpense('ACTIVE', '')).toThrow(ExpenseVoidReasonInvalidError);
    });
  });
});
