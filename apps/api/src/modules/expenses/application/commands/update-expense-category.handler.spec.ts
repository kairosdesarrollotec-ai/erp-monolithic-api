import { ForbiddenException } from '@nestjs/common';
import { UpdateExpenseCategoryHandler } from './update-expense-category.handler';
import { UpdateExpenseCategoryCommand } from './update-expense-category.command';
import { ExpenseCategoryRecord } from '../../domain/expense.types';
import { ExpenseCategoryNotFoundError } from '../../domain/expense-errors';

describe('UpdateExpenseCategoryHandler (BR-GAS-008)', () => {
  const companyId = '11111111-1111-1111-1111-111111111111';
  const categoryId = 'cat-1';

  let handler: UpdateExpenseCategoryHandler;
  let categoryRepo: any;
  let accessService: any;
  let auditRepo: any;
  let outboxRepo: any;
  let prisma: any;

  const mockCategory: ExpenseCategoryRecord = {
    id: categoryId,
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    code: 'LUZ',
    name: 'Luz y Energía Eléctrica',
    group: 'SERVICIOS_BASICOS',
    requiresVehicle: false,
    active: false,
    createdAt: new Date(),
    createdBy: 'uid-1',
    updatedAt: new Date(),
    updatedBy: 'uid-1',
  };

  beforeEach(() => {
    categoryRepo = {
      findById: jest.fn().mockResolvedValue(mockCategory),
      update: jest.fn().mockResolvedValue(mockCategory),
    };
    accessService = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId,
        roleId: 'role-ger',
      }),
    };
    auditRepo = {
      recordExpenseEvent: jest.fn().mockResolvedValue(undefined),
    };
    outboxRepo = {
      publish: jest.fn().mockResolvedValue(undefined),
    };
    prisma = {
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb({})),
    };

    handler = new UpdateExpenseCategoryHandler(
      categoryRepo,
      accessService,
      auditRepo,
      outboxRepo,
      prisma,
    );
  });

  it('actualiza o desactiva exitosamente una categoría, audita y emite outbox', async () => {
    const cmd = new UpdateExpenseCategoryCommand(
      'uid-1',
      categoryId,
      companyId,
      'Luz y Energía Eléctrica',
      undefined,
      false, // desactivar
    );

    const result = await handler.execute(cmd);

    expect(result.id).toBe(categoryId);
    expect(categoryRepo.update).toHaveBeenCalledWith(
      categoryId,
      { operatingCompanyId: companyId },
      expect.objectContaining({
        name: 'Luz y Energía Eléctrica',
        active: false,
      }),
      expect.anything(),
    );
    expect(auditRepo.recordExpenseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXPENSE_CATEGORY_UPDATED',
        entityId: categoryId,
      }),
      expect.anything(),
    );
    expect(outboxRepo.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ExpenseCategoryChanged',
        aggregateId: categoryId,
      }),
      expect.anything(),
    );
  });

  it('rechaza si la categoría no existe (404 EXPENSE_CATEGORY_NOT_FOUND)', async () => {
    categoryRepo.findById.mockResolvedValueOnce(null);

    const cmd = new UpdateExpenseCategoryCommand(
      'uid-1',
      'cat-inexistente',
      companyId,
      'Nuevo Nombre',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseCategoryNotFoundError);
  });

  it('lanza 403 ForbiddenException si el usuario no tiene permiso EXPENSE.MANAGE_CATEGORIES', async () => {
    accessService.authorize.mockRejectedValueOnce(
      new ForbiddenException('Tu rol no tiene permiso para realizar la accion MANAGE_CATEGORIES'),
    );
    const cmd = new UpdateExpenseCategoryCommand(
      'uid-campo',
      categoryId,
      companyId,
      'Nuevo Nombre',
    );
    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
