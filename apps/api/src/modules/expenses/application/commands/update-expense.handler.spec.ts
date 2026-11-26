import { UpdateExpenseHandler } from './update-expense.handler';
import { UpdateExpenseCommand } from './update-expense.command';
import { ExpenseRecord } from '../../domain/expense.types';
import { ExpenseNotFoundError, ExpenseVersionConflictError } from '../../domain/expense-errors';

describe('UpdateExpenseHandler (BR-GAS-007)', () => {
  const companyId = '11111111-1111-1111-1111-111111111111';
  const expenseId = 'exp-1';

  let handler: UpdateExpenseHandler;
  let expenseRepo: any;
  let accessService: any;
  let auditRepo: any;
  let prisma: any;

  const mockUpdatedExpense: ExpenseRecord = {
    id: expenseId,
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    branchId: 'branch-1',
    categoryId: 'cat-1',
    expenseDate: new Date('2026-11-03T00:00:00.000Z'),
    amount: 180.5,
    currency: 'PEN',
    provider: 'Electrocentro Modificado',
    description: 'Descripción corregida',
    vehicleId: null,
    vehiclePlate: null,
    voucherDocumentId: 'voucher-1',
    voucherFileType: 'image/jpeg',
    paymentMethod: 'YAPE',
    paymentOperationNumber: 'OP-5566',
    status: 'ACTIVE',
    voidReason: null,
    voidedBy: null,
    voidedAt: null,
    createdAt: new Date(),
    createdBy: 'uid-1',
    updatedAt: new Date(),
    updatedBy: 'uid-1',
    version: 2,
  };

  beforeEach(() => {
    expenseRepo = {
      updateMinorData: jest.fn().mockResolvedValue(mockUpdatedExpense),
    };
    accessService = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId,
        branchId: 'branch-1',
        roleId: 'role-fin',
      }),
    };
    auditRepo = {
      recordExpenseEvent: jest.fn().mockResolvedValue(undefined),
    };
    prisma = {
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb({})),
    };

    handler = new UpdateExpenseHandler(
      expenseRepo,
      accessService,
      auditRepo,
      prisma,
    );
  });

  it('actualiza exitosamente datos menores (descripción, proveedor, medio, operación) y audita', async () => {
    const cmd = new UpdateExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      1,
      'Descripción corregida',
      'Electrocentro Modificado',
      'YAPE',
      'OP-5566',
    );

    const result = await handler.execute(cmd);

    expect(result.version).toBe(2);
    expect(result.description).toBe('Descripción corregida');
    expect(auditRepo.recordExpenseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXPENSE_UPDATED',
        entityId: expenseId,
      }),
      expect.anything(),
    );
  });

  it('falla con 412 si hay conflicto de versión optimista', async () => {
    expenseRepo.updateMinorData.mockRejectedValueOnce(new ExpenseVersionConflictError());

    const cmd = new UpdateExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      1,
      'Descripción desactualizada',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseVersionConflictError);
  });

  it('falla con 404 si el gasto no existe en la empresa', async () => {
    expenseRepo.updateMinorData.mockRejectedValueOnce(new ExpenseNotFoundError(expenseId));

    const cmd = new UpdateExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      1,
      'Nueva descripción',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseNotFoundError);
  });

  it('guarda updatedByName resolviendo el nombre desde Employee', async () => {
    prisma.employee = {
      findFirst: jest.fn().mockResolvedValue({
        fullName: 'Pedro Editor',
        email: 'pedro@veloxrent.com',
      }),
    };
    const cmd = new UpdateExpenseCommand(
      'uid-editor',
      expenseId,
      companyId,
      1,
      'Descripción modificada',
    );
    await handler.execute(cmd);

    expect(expenseRepo.updateMinorData).toHaveBeenCalledWith(
      expenseId,
      expect.anything(),
      expect.objectContaining({
        updatedBy: 'uid-editor',
        updatedByName: 'Pedro Editor',
      }),
      1,
      expect.anything(),
    );
  });
});
