import { ForbiddenException } from '@nestjs/common';
import { CreateExpenseHandler } from './create-expense.handler';
import { CreateExpenseCommand } from './create-expense.command';
import { ExpenseCategoryRecord, ExpenseRecord } from '../../domain/expense.types';
import {
  ExpenseCategoryInactiveError,
  ExpenseCategoryNotFoundError,
  ExpenseFutureDateError,
  ExpenseInvalidAmountError,
  ExpenseRequiredVehicleMissingError,
  ExpenseStorageVerificationError,
  ExpenseVehicleNotFoundError,
  ExpenseVoucherNotFoundError,
  ExpenseVoucherRequiredError,
  InvalidExpenseVoucherError,
} from '../../domain/expense-errors';

describe('CreateExpenseHandler', () => {
  const companyId = '11111111-1111-1111-1111-111111111111';
  const branchId = '22222222-2222-2222-2222-222222222222';
  const categoryId = '33333333-3333-3333-3333-333333333333';
  const vehicleId = '44444444-4444-4444-4444-444444444444';
  const voucherId = '55555555-5555-5555-5555-555555555555';
  const now = new Date('2026-11-03T15:00:00.000Z'); // 2026-11-03 10:00 Lima

  let handler: CreateExpenseHandler;
  let expenseRepo: any;
  let categoryRepo: any;
  let voucherStorage: any;
  let accessService: any;
  let auditRepo: any;
  let outboxRepo: any;
  let clock: any;
  let prisma: any;

  const mockCategory: ExpenseCategoryRecord = {
    id: categoryId,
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

  const mockCreatedExpense: ExpenseRecord = {
    id: 'exp-1',
    organizationId: 'org-1',
    operatingCompanyId: companyId,
    branchId,
    categoryId,
    expenseDate: new Date('2026-11-03T00:00:00.000Z'),
    amount: 180.5,
    currency: 'PEN',
    provider: 'Electrocentro',
    description: 'Recibo de luz del mes',
    vehicleId: null,
    vehiclePlate: null,
    voucherDocumentId: voucherId,
    voucherFileType: 'image/jpeg',
    paymentMethod: 'TRANSFERENCIA',
    paymentOperationNumber: 'OP-1234',
    status: 'ACTIVE',
    voidReason: null,
    voidedBy: null,
    voidedAt: null,
    createdAt: now,
    createdBy: 'uid-1',
    updatedAt: now,
    updatedBy: 'uid-1',
    version: 1,
  };

  beforeEach(() => {
    expenseRepo = {
      create: jest.fn().mockResolvedValue(mockCreatedExpense),
    };
    categoryRepo = {
      findById: jest.fn().mockResolvedValue(mockCategory),
    };
    voucherStorage = {
      exists: jest.fn().mockResolvedValue(true),
      getMetadata: jest.fn().mockResolvedValue({
        sizeBytes: 1024 * 100,
        contentType: 'image/jpeg',
      }),
    };
    accessService = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId,
        branchId,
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
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: vehicleId, plate: 'Z7A-434' }),
      },
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb({})),
    };

    handler = new CreateExpenseHandler(
      expenseRepo,
      categoryRepo,
      voucherStorage,
      accessService,
      auditRepo,
      outboxRepo,
      clock,
      prisma,
    );
  });

  it('registra exitosamente un gasto con voucher y fecha válida', async () => {
    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-03',
      'Recibo de luz del mes',
      voucherId,
      'Electrocentro',
      'TRANSFERENCIA',
      'OP-1234',
    );

    const result = await handler.execute(cmd);

    expect(result.id).toBe('exp-1');
    expect(expenseRepo.create).toHaveBeenCalled();
    expect(auditRepo.recordExpenseEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EXPENSE_REGISTERED',
        entityId: 'exp-1',
      }),
      expect.anything(),
    );
    expect(outboxRepo.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'ExpenseRegistered',
        aggregateId: 'exp-1',
      }),
      expect.anything(),
    );
  });

  it('lanza 422 ExpenseVoucherNotFoundError si el comprobante no existe en el almacenamiento', async () => {
    voucherStorage.getMetadata.mockResolvedValue(null);

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-03',
      'Recibo de luz del mes',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseVoucherNotFoundError);
    expect(voucherStorage.getMetadata).toHaveBeenCalledWith({
      companyId,
      voucherDocumentId: voucherId,
    });
    expect(expenseRepo.create).not.toHaveBeenCalled();
  });

  it('lanza 422 InvalidExpenseVoucherError si el archivo en storage supera los 12 MB', async () => {
    voucherStorage.getMetadata.mockResolvedValue({
      sizeBytes: 13 * 1024 * 1024,
      contentType: 'application/pdf',
    });

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-03',
      'Recibo de luz del mes',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    expect(expenseRepo.create).not.toHaveBeenCalled();
  });

  it('lanza 422 InvalidExpenseVoucherError si el contentType en storage no está permitido', async () => {
    voucherStorage.getMetadata.mockResolvedValue({
      sizeBytes: 2048,
      contentType: 'application/zip',
    });

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-03',
      'Recibo de luz del mes',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    expect(expenseRepo.create).not.toHaveBeenCalled();
  });

  it('propaga error de infraestructura 503 si el almacenamiento falla al consultar metadatos', async () => {
    voucherStorage.getMetadata.mockRejectedValue(
      new ExpenseStorageVerificationError('Fallo en Cloud Storage'),
    );

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-03',
      'Recibo de luz del mes',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseStorageVerificationError);
    expect(expenseRepo.create).not.toHaveBeenCalled();
  });

  it('rechaza fecha posterior a hoy en Lima (422 EXPENSE_FUTURE_DATE)', async () => {
    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-04',
      'Recibo futuro',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseFutureDateError);
  });

  it('rechaza monto <= 0 (400 EXPENSE_INVALID_AMOUNT)', async () => {
    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      0,
      'PEN',
      '2026-11-03',
      'Recibo cero',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseInvalidAmountError);
  });

  it('rechaza voucher vacío (422 EXPENSE_VOUCHER_REQUIRED)', async () => {
    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      100,
      'PEN',
      '2026-11-03',
      'Recibo sin voucher',
      '',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseVoucherRequiredError);
  });

  it('rechaza categoría de mantenimiento si falta vehículo (422 EXPENSE_REQUIRED_VEHICLE_MISSING)', async () => {
    categoryRepo.findById.mockResolvedValueOnce({
      ...mockCategory,
      group: 'MANTENIMIENTO_VEHICULO',
      requiresVehicle: true,
    });

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      250,
      'PEN',
      '2026-11-03',
      'Cambio de aceite',
      voucherId,
      null,
      null,
      null,
      null, // sin vehículo
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseRequiredVehicleMissingError);
  });

  it('rechaza categoría inactiva (422 EXPENSE_CATEGORY_INACTIVE)', async () => {
    categoryRepo.findById.mockResolvedValueOnce({
      ...mockCategory,
      active: false,
    });

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      100,
      'PEN',
      '2026-11-03',
      'Gasto categoría inactiva',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseCategoryInactiveError);
  });

  it('rechaza si la categoría no existe (404 EXPENSE_CATEGORY_NOT_FOUND)', async () => {
    categoryRepo.findById.mockResolvedValueOnce(null);

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      'cat-inexistente',
      100,
      'PEN',
      '2026-11-03',
      'Gasto categoría inexistente',
      voucherId,
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseCategoryNotFoundError);
  });

  it('rechaza si el vehículo no existe en la empresa (404 EXPENSE_VEHICLE_NOT_FOUND)', async () => {
    prisma.vehicle.findFirst.mockResolvedValueOnce(null);

    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      100,
      'PEN',
      '2026-11-03',
      'Gasto vehículo ajeno',
      voucherId,
      null,
      null,
      null,
      'veh-inexistente',
    );

    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ExpenseVehicleNotFoundError);
  });

  it('lanza 403 ForbiddenException si el usuario no tiene permiso EXPENSE.CREATE', async () => {
    accessService.authorize.mockRejectedValueOnce(
      new ForbiddenException('Tu rol no tiene permiso para realizar la accion CREATE'),
    );
    const cmd = new CreateExpenseCommand(
      'uid-campo',
      companyId,
      branchId,
      categoryId,
      100,
      'PEN',
      '2026-11-03',
      'Sin permiso',
      voucherId,
    );
    await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('guarda createdByName y updatedByName resolviendo el nombre desde Employee o correo de fallback', async () => {
    prisma.employee = {
      findFirst: jest.fn().mockResolvedValue({
        fullName: 'Maria Finanzas',
        email: 'maria@veloxrent.com',
      }),
    };
    const cmd = new CreateExpenseCommand(
      'uid-1',
      companyId,
      branchId,
      categoryId,
      180.5,
      'PEN',
      '2026-11-03',
      'Recibo de luz del mes',
      voucherId,
      'Electrocentro',
    );
    await handler.execute(cmd);

    expect(expenseRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        createdByName: 'Maria Finanzas',
        updatedByName: 'Maria Finanzas',
      }),
      expect.anything(),
    );
  });
});
