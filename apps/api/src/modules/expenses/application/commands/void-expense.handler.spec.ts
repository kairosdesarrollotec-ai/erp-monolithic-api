import { ForbiddenException } from '@nestjs/common';
import { VoidExpenseHandler } from './void-expense.handler';
import { VoidExpenseCommand } from './void-expense.command';
import { ExpenseRecord } from '../../domain/expense.types';
import {
  ExpenseAlreadyVoidedError,
  ExpenseNotFoundError,
  ExpenseVersionConflictError,
  ExpenseVoidReasonInvalidError,
} from '../../domain/expense-errors';

describe('VoidExpenseHandler (BR-GAS-006)', () => {
  const companyId = '11111111-1111-1111-1111-111111111111';
  const expenseId = 'exp-1';
  const now = new Date('2026-11-03T16:00:00.000Z');

  let handler: VoidExpenseHandler;
  let expenseRepo: any;
  let accessService: any;
  let auditRepo: any;
  let outboxRepo: any;
  let clock: any;
  let prisma: any;

  const mockActiveExpense: ExpenseRecord = {
    id: expenseId,
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    branchId: 'branch-1',
    categoryId: 'cat-1',
    expenseDate: new Date('2026-11-03T00:00:00.000Z'),
    amount: 180.5,
    currency: 'PEN',
    provider: 'Electrocentro',
    description: 'Recibo con error en monto',
    vehicleId: null,
    vehiclePlate: null,
    voucherDocumentId: 'voucher-1',
    voucherFileType: 'image/jpeg',
    paymentMethod: 'TRANSFERENCIA',
    paymentOperationNumber: 'OP-1234',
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

  const mockVoidedExpense: ExpenseRecord = {
    ...mockActiveExpense,
    status: 'VOIDED',
    voidReason: 'Monto ingresado por error; se registrará de nuevo',
    voidedBy: 'uid-1',
    voidedAt: now,
    version: 2,
  };

  beforeEach(() => {
    expenseRepo = {
      findById: jest.fn().mockResolvedValue(mockActiveExpense),
      voidExpense: jest.fn().mockResolvedValue(mockVoidedExpense),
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
    outboxRepo = {
      publish: jest.fn().mockResolvedValue(undefined),
    };
    clock = {
      now: jest.fn().mockReturnValue(now),
    };
    prisma = {
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb({})),
    };

    handler = new VoidExpenseHandler(
      expenseRepo,
      accessService,
      auditRepo,
      outboxRepo,
      clock,
      prisma,
    );
  });

  it('anula exitosamente un gasto ACTIVE con motivo >= 5 caracteres, audita y emite outbox', async () => {
    const cmd = new VoidExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      1,
      'Monto ingresado por error; se registrará de nuevo',
    );

    const result = await handler.execute(cmd);

    expect(result.status).toBe('VOIDED');
    expect(result.version).toBe(2);
    expect(auditRepo.recordExpenseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXPENSE_VOIDED',
        entityId: expenseId,
      }),
      expect.anything(),
    );
    expect(outboxRepo.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ExpenseVoided',
        aggregateId: expenseId,
      }),
      expect.anything(),
    );
  });

  it('rechaza anulación si el motivo tiene menos de 5 caracteres (400 EXPENSE_VOID_REASON_INVALID)', async () => {
    const cmd = new VoidExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      1,
      'err',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseVoidReasonInvalidError);
  });

  it('rechaza anulación si el gasto ya estaba VOIDED (409 EXPENSE_ALREADY_VOIDED)', async () => {
    expenseRepo.findById.mockResolvedValueOnce({
      ...mockActiveExpense,
      status: 'VOIDED',
    });

    const cmd = new VoidExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      1,
      'Intento de doble anulación',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseAlreadyVoidedError);
  });

  it('rechaza con 412 si la versión no coincide', async () => {
    expenseRepo.voidExpense.mockRejectedValueOnce(new ExpenseVersionConflictError());

    const cmd = new VoidExpenseCommand(
      'uid-1',
      expenseId,
      companyId,
      99,
      'Motivo válido para anular',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseVersionConflictError);
  });

  it('rechaza con 404 si el gasto no existe', async () => {
    expenseRepo.findById.mockResolvedValueOnce(null);

    const cmd = new VoidExpenseCommand(
      'uid-1',
      'exp-inexistente',
      companyId,
      1,
      'Motivo válido para anular',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseNotFoundError);
  });

  it('lanza 403 ForbiddenException si el usuario no tiene permiso EXPENSE.VOID', async () => {
    accessService.authorize.mockRejectedValueOnce(
      new ForbiddenException('Tu rol no tiene permiso para realizar la accion VOID'),
    );
    const cmd = new VoidExpenseCommand(
      'uid-campo',
      expenseId,
      companyId,
      1,
      'Motivo válido para anular',
    );
    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('guarda voidedByName y updatedByName resolviendo el nombre desde Employee o correo', async () => {
    prisma.employee = {
      findFirst: jest.fn().mockResolvedValue({
        fullName: 'Carlos Gerente',
        email: 'carlos@veloxrent.com',
      }),
    };
    const cmd = new VoidExpenseCommand(
      'uid-void',
      expenseId,
      companyId,
      1,
      'Gasto duplicado en sistema',
    );
    await handler.execute(cmd);

    expect(expenseRepo.voidExpense).toHaveBeenCalledWith(
      expenseId,
      expect.anything(),
      expect.objectContaining({
        voidedBy: 'uid-void',
        voidedByName: 'Carlos Gerente',
        updatedBy: 'uid-void',
        updatedByName: 'Carlos Gerente',
      }),
      1,
      expect.anything(),
    );
  });
});
