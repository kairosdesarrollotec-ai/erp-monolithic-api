import { ExpensesController } from './expenses.controller';
import { ExpenseRecord } from '../../domain/expense.types';

describe('ExpensesController', () => {
  let controller: ExpensesController;
  let createExpenseHandler: any;
  let requestVoucherUploadUrlHandler: any;
  let updateExpenseHandler: any;
  let voidExpenseHandler: any;
  let getExpenseHandler: any;
  let listExpensesHandler: any;
  let voucherStorage: any;

  const mockRecord: ExpenseRecord = {
    id: 'exp-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    categoryId: 'cat-1',
    category: null,
    expenseDate: new Date('2026-11-03T00:00:00.000Z'),
    amount: 180.5,
    currency: 'PEN',
    provider: 'Electrocentro',
    description: 'Recibo de luz',
    vehicleId: null,
    vehiclePlate: null,
    voucherDocumentId: '550e8400-e29b-41d4-a716-446655440000',
    voucherFileType: 'image/jpeg',
    paymentMethod: 'TRANSFERENCIA',
    paymentOperationNumber: 'OP-123',
    status: 'ACTIVE',
    voidReason: null,
    voidedBy: null,
    voidedAt: null,
    createdAt: new Date('2026-11-03T10:00:00.000Z'),
    createdBy: 'uid-1',
    updatedAt: new Date('2026-11-03T10:00:00.000Z'),
    updatedBy: 'uid-1',
    version: 1,
  };

  beforeEach(() => {
    createExpenseHandler = { execute: jest.fn().mockResolvedValue(mockRecord) };
    requestVoucherUploadUrlHandler = {
      execute: jest.fn().mockResolvedValue({
        documentId: 'doc-upload-1',
        uploadUrl: 'https://storage.googleapis.com/bucket/upload.pdf',
        expiresAt: new Date('2026-11-03T22:00:00.000Z'),
        headers: { 'x-goog-content-length-range': '1,12582912' },
      }),
    };
    updateExpenseHandler = { execute: jest.fn().mockResolvedValue({ ...mockRecord, version: 2 }) };
    voidExpenseHandler = { execute: jest.fn().mockResolvedValue({ ...mockRecord, status: 'VOIDED', version: 2 }) };
    getExpenseHandler = { execute: jest.fn().mockResolvedValue(mockRecord) };
    listExpensesHandler = {
      execute: jest.fn().mockResolvedValue({
        items: [mockRecord],
        total: 1,
        totalActiveAmount: 180.5,
        limit: 20,
        offset: 0,
      }),
    };
    voucherStorage = {
      generateSignedReadUrl: jest.fn().mockResolvedValue('https://storage.googleapis.com/bucket/voucher.jpg'),
    };

    controller = new ExpensesController(
      createExpenseHandler,
      requestVoucherUploadUrlHandler,
      updateExpenseHandler,
      voidExpenseHandler,
      getExpenseHandler,
      listExpensesHandler,
      voucherStorage,
    );
  });

  it('requestVoucherUploadUrl retorna sesión de subida con documentId, uploadUrl y expiresAt', async () => {
    const res = await controller.requestVoucherUploadUrl(
      { firebaseUid: 'uid-1' } as any,
      {
        companyId: 'comp-1',
        branchId: 'branch-1',
        contentType: 'application/pdf',
        fileName: 'recibo.pdf',
        sizeBytes: 1024,
      },
    );
    expect(res.documentId).toBe('doc-upload-1');
    expect(res.uploadUrl).toBe('https://storage.googleapis.com/bucket/upload.pdf');
    expect(res.expiresAt).toBe('2026-11-03T22:00:00.000Z');
  });

  it('listExpenses retorna items con voucherUrl y totalActiveAmount', async () => {
    const res = await controller.listExpenses(
      { firebaseUid: 'uid-1' } as any,
      { companyId: 'comp-1' } as any,
    );
    expect(res.total).toBe(1);
    expect(res.totalActiveAmount).toBe(180.5);
    expect(res.items[0].voucherUrl).toBe('https://storage.googleapis.com/bucket/voucher.jpg');
  });

  it('createExpense retorna ExpenseResponse con voucherUrl', async () => {
    const res = await controller.createExpense(
      { firebaseUid: 'uid-1' } as any,
      {
        companyId: 'comp-1',
        branchId: 'branch-1',
        categoryId: 'cat-1',
        amount: 180.5,
        currency: 'PEN',
        expenseDate: '2026-11-03',
        description: 'Recibo de luz',
        voucherDocumentId: '550e8400-e29b-41d4-a716-446655440000',
      } as any,
    );
    expect(res.id).toBe('exp-1');
    expect(res.voucherUrl).toBe('https://storage.googleapis.com/bucket/voucher.jpg');
  });

  it('getExpense fija header ETag con la versión', async () => {
    const setHeader = jest.fn();
    const res = await controller.getExpense(
      { firebaseUid: 'uid-1' } as any,
      'exp-1',
      { setHeader } as any,
    );
    expect(setHeader).toHaveBeenCalledWith('ETag', '"1"');
    expect(res.id).toBe('exp-1');
  });

  it('updateExpense parsea If-Match y actualiza datos menores', async () => {
    const res = await controller.updateExpense(
      { firebaseUid: 'uid-1' } as any,
      'exp-1',
      '"1"',
      { description: 'Nueva descripción' },
    );
    expect(res.version).toBe(2);
    expect(updateExpenseHandler.execute).toHaveBeenCalled();
  });

  it('updateExpense lanza 428 si falta el header If-Match', async () => {
    await expect(
      controller.updateExpense({ firebaseUid: 'uid-1' } as any, 'exp-1', undefined as any, { description: 'test' }),
    ).rejects.toThrow();
  });

  it('voidExpense parsea If-Match y anula con motivo', async () => {
    const res = await controller.voidExpense(
      { firebaseUid: 'uid-1' } as any,
      'exp-1',
      '"1"',
      { reason: 'Motivo suficiente para anular' },
    );
    expect(res.status).toBe('VOIDED');
    expect(voidExpenseHandler.execute).toHaveBeenCalled();
  });

  it('voidExpense lanza 428 si falta el header If-Match', async () => {
    await expect(
      controller.voidExpense({ firebaseUid: 'uid-1' } as any, 'exp-1', undefined as any, { reason: 'motivo de prueba' }),
    ).rejects.toThrow();
  });
});
