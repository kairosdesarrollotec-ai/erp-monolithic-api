import { ForbiddenException } from '@nestjs/common';
import { CreateExpenseCategoryHandler } from './create-expense-category.handler';
import { CreateExpenseCategoryCommand } from './create-expense-category.command';
import { ExpenseCategoryRecord } from '../../domain/expense.types';
import { ExpenseCategoryCodeAlreadyExistsError } from '../../domain/expense-errors';

describe('CreateExpenseCategoryHandler (BR-GAS-008)', () => {
  const companyId = '11111111-1111-1111-1111-111111111111';

  let handler: CreateExpenseCategoryHandler;
  let categoryRepo: any;
  let accessService: any;
  let auditRepo: any;
  let outboxRepo: any;
  let prisma: any;

  const mockCategory: ExpenseCategoryRecord = {
    id: 'cat-new',
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    code: 'TALLER_MECANICO',
    name: 'Taller mecánico y mano de obra',
    group: 'MANTENIMIENTO_VEHICULO',
    requiresVehicle: true,
    active: true,
    createdAt: new Date(),
    createdBy: 'uid-1',
    updatedAt: new Date(),
    updatedBy: 'uid-1',
  };

  beforeEach(() => {
    categoryRepo = {
      findByCode: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(mockCategory),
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

    handler = new CreateExpenseCategoryHandler(
      categoryRepo,
      accessService,
      auditRepo,
      outboxRepo,
      prisma,
    );
  });

  it('crea exitosamente una categoría, audita y emite outbox', async () => {
    const cmd = new CreateExpenseCategoryCommand(
      'uid-1',
      companyId,
      'taller_mecanico',
      'Taller mecánico y mano de obra',
      'MANTENIMIENTO_VEHICULO',
      true,
    );

    const result = await handler.execute(cmd);

    expect(result.id).toBe('cat-new');
    expect(categoryRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'TALLER_MECANICO',
        name: 'Taller mecánico y mano de obra',
        group: 'MANTENIMIENTO_VEHICULO',
        requiresVehicle: true,
      }),
      expect.anything(),
    );
    expect(auditRepo.recordExpenseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXPENSE_CATEGORY_CREATED',
        entityId: 'cat-new',
      }),
      expect.anything(),
    );
    expect(outboxRepo.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ExpenseCategoryChanged',
        aggregateId: 'cat-new',
      }),
      expect.anything(),
    );
  });

  it('rechaza si el código ya existe en la empresa (409 EXPENSE_CATEGORY_CODE_ALREADY_EXISTS)', async () => {
    categoryRepo.findByCode.mockResolvedValueOnce(mockCategory);

    const cmd = new CreateExpenseCategoryCommand(
      'uid-1',
      companyId,
      'TALLER_MECANICO',
      'Otro taller',
      'MANTENIMIENTO_VEHICULO',
      true,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(
      ExpenseCategoryCodeAlreadyExistsError,
    );
  });

  it('lanza 403 ForbiddenException si el usuario no tiene permiso EXPENSE.MANAGE_CATEGORIES', async () => {
    accessService.authorize.mockRejectedValueOnce(
      new ForbiddenException('Tu rol no tiene permiso para realizar la accion MANAGE_CATEGORIES'),
    );
    const cmd = new CreateExpenseCategoryCommand(
      'uid-campo',
      companyId,
      'NUEVA',
      'Nueva categoría',
      'OTROS',
      false,
    );
    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
