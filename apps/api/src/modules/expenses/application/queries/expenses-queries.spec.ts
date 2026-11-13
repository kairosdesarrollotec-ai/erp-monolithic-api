import { ForbiddenException } from '@nestjs/common';
import { GetExpenseHandler } from './get-expense.handler';
import { GetExpenseQuery } from './get-expense.query';
import { ListExpensesHandler } from './list-expenses.handler';
import { ListExpensesQuery } from './list-expenses.query';
import { ListExpenseCategoriesHandler } from './list-expense-categories.handler';
import { ListExpenseCategoriesQuery } from './list-expense-categories.query';
import { ExpenseCategoryRecord, ExpenseRecord } from '../../domain/expense.types';
import { ExpenseNotFoundError } from '../../domain/expense-errors';

describe('Expenses Queries', () => {
  const companyId = '11111111-1111-1111-1111-111111111111';
  const branchId = '22222222-2222-2222-2222-222222222222';
  const expenseId = 'exp-1';

  const mockExpense: ExpenseRecord = {
    id: expenseId,
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    branchId,
    categoryId: 'cat-1',
    expenseDate: new Date('2026-11-03T00:00:00.000Z'),
    amount: 180.5,
    currency: 'PEN',
    provider: 'Electrocentro',
    description: 'Recibo de luz',
    vehicleId: null,
    vehiclePlate: null,
    voucherDocumentId: 'voucher-1',
    voucherFileType: 'image/jpeg',
    paymentMethod: 'TRANSFERENCIA',
    paymentOperationNumber: 'OP-123',
    status: 'ACTIVE',
    voidReason: null,
    voidedBy: null,
    voidedAt: null,
    createdAt: new Date(),
    createdBy: 'uid-1',
    updatedAt: new Date(),
    updatedBy: 'uid-1',
    version: 1,
  };

  const mockCategory: ExpenseCategoryRecord = {
    id: 'cat-1',
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    code: 'LUZ',
    name: 'Luz',
    group: 'SERVICIOS_BASICOS',
    requiresVehicle: false,
    active: true,
    createdAt: new Date(),
    createdBy: 'uid-1',
    updatedAt: new Date(),
    updatedBy: 'uid-1',
  };

  describe('GetExpenseHandler', () => {
    it('obtiene el detalle del gasto', async () => {
      const expenseRepo = { findById: jest.fn().mockResolvedValue(mockExpense) };
      const accessService = {
        authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
      };

      const handler = new GetExpenseHandler(expenseRepo as any, accessService as any);
      const result = await handler.execute(new GetExpenseQuery('uid-1', expenseId, companyId));

      expect(result.id).toBe(expenseId);
      expect(accessService.authorize).toHaveBeenCalledWith(
        expect.objectContaining({ firebaseUid: 'uid-1', companyId, action: 'READ' }),
      );
    });

    it('lanza 404 si el gasto no pertenece a la empresa', async () => {
      const expenseRepo = { findById: jest.fn().mockResolvedValue(null) };
      const accessService = {
        authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
      };

      const handler = new GetExpenseHandler(expenseRepo as any, accessService as any);
      await expect(handler.execute(new GetExpenseQuery('uid-1', expenseId, companyId))).rejects.toBeInstanceOf(
        ExpenseNotFoundError,
      );
    });

    it('lanza 403 ForbiddenException si el usuario no tiene permiso EXPENSE.READ', async () => {
      const expenseRepo = { findById: jest.fn() };
      const accessService = {
        authorize: jest.fn().mockRejectedValue(
          new ForbiddenException('Tu rol no tiene permiso para realizar la accion READ'),
        ),
      };

      const handler = new GetExpenseHandler(expenseRepo as any, accessService as any);
      await expect(handler.execute(new GetExpenseQuery('uid-campo', expenseId, companyId))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('obtiene el gasto buscando sin companyId y autorizando con la empresa y sede del registro (líneas 31-43)', async () => {
      const expenseRepo = { findById: jest.fn().mockResolvedValue(mockExpense) };
      const accessService = {
        authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
      };

      const handler = new GetExpenseHandler(expenseRepo as any, accessService as any);
      // Query sin companyId
      const result = await handler.execute(new GetExpenseQuery('uid-1', expenseId));

      expect(result.id).toBe(expenseId);
      expect(expenseRepo.findById).toHaveBeenCalledWith(expenseId);
      expect(accessService.authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          firebaseUid: 'uid-1',
          companyId: mockExpense.operatingCompanyId,
          branchId: mockExpense.branchId,
          action: 'READ',
        }),
      );
    });

    it('lanza 404 ExpenseNotFoundError si el gasto no existe al consultar sin companyId (línea 33)', async () => {
      const expenseRepo = { findById: jest.fn().mockResolvedValue(null) };
      const accessService = { authorize: jest.fn() };

      const handler = new GetExpenseHandler(expenseRepo as any, accessService as any);
      await expect(handler.execute(new GetExpenseQuery('uid-1', 'exp-inexistente'))).rejects.toBeInstanceOf(
        ExpenseNotFoundError,
      );
      expect(accessService.authorize).not.toHaveBeenCalled();
    });
  });

  describe('ListExpensesHandler', () => {
    it('retorna la lista paginada y el totalActiveAmount excluyendo anulados', async () => {
      const expenseRepo = {
        list: jest.fn().mockResolvedValue({
          items: [mockExpense],
          total: 1,
          totalActiveAmount: 180.5,
        }),
      };
      const accessService = {
        authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
      };

      const handler = new ListExpensesHandler(expenseRepo as any, accessService as any);
      const result = await handler.execute(
        new ListExpensesQuery('uid-1', companyId, branchId, '2026-10-01', '2026-10-31'),
      );

      expect(result.total).toBe(1);
      expect(result.totalActiveAmount).toBe(180.5);
      expect(result.items).toHaveLength(1);
      expect(accessService.authorize).toHaveBeenCalledWith(
        expect.objectContaining({ firebaseUid: 'uid-1', companyId, branchId, action: 'READ' }),
      );
      expect(expenseRepo.list).toHaveBeenCalledWith(
        expect.objectContaining({ operatingCompanyId: companyId, branchId }),
      );
    });
  });

  describe('ListExpenseCategoriesHandler', () => {
    it('retorna categorías si el usuario tiene EXPENSE.READ', async () => {
      const categoryRepo = { list: jest.fn().mockResolvedValue([mockCategory]) };
      const accessService = {
        resolveContext: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
        isAllowed: jest.fn().mockImplementation(async (_ctx, action) => action === 'READ'),
      };

      const handler = new ListExpenseCategoriesHandler(categoryRepo as any, accessService as any);
      const result = await handler.execute(new ListExpenseCategoriesQuery('uid-1', companyId, true));

      expect(result).toHaveLength(1);
    });

    it('retorna categorías si el usuario tiene EXPENSE.MANAGE_CATEGORIES', async () => {
      const categoryRepo = { list: jest.fn().mockResolvedValue([mockCategory]) };
      const accessService = {
        resolveContext: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
        isAllowed: jest.fn().mockImplementation(async (_ctx, action) => action === 'MANAGE_CATEGORIES'),
      };

      const handler = new ListExpenseCategoriesHandler(categoryRepo as any, accessService as any);
      const result = await handler.execute(new ListExpenseCategoriesQuery('uid-1', companyId));

      expect(result).toHaveLength(1);
    });

    it('lanza 403 ForbiddenException si no tiene ni READ ni MANAGE_CATEGORIES', async () => {
      const categoryRepo = { list: jest.fn() };
      const accessService = {
        resolveContext: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId, roleId: 'role-1' }),
        isAllowed: jest.fn().mockResolvedValue(false),
      };

      const handler = new ListExpenseCategoriesHandler(categoryRepo as any, accessService as any);
      await expect(handler.execute(new ListExpenseCategoriesQuery('uid-1', companyId))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
