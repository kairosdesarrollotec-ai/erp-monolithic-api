import { ForbiddenException } from '@nestjs/common';
import { RequestExpenseVoucherUploadUrlHandler } from './request-expense-voucher-upload-url.handler';
import { RequestExpenseVoucherUploadUrlCommand } from './request-expense-voucher-upload-url.command';
import { InvalidExpenseVoucherError } from '../../domain/expense-errors';

describe('RequestExpenseVoucherUploadUrlHandler (F-05 / Bloque G)', () => {
  let handler: RequestExpenseVoucherUploadUrlHandler;
  let accessServiceMock: any;
  let voucherStorageMock: any;

  beforeEach(() => {
    accessServiceMock = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        roleId: 'role-fin',
      }),
    };
    voucherStorageMock = {
      generateSignedUploadUrl: jest.fn().mockResolvedValue({
        documentId: 'doc-1234',
        uploadUrl: 'https://storage.googleapis.com/bucket/expenses/comp-1/doc-1234',
        expiresAt: new Date('2026-11-03T22:00:00.000Z'),
        headers: { 'x-goog-content-length-range': '1,12582912' },
      }),
    };
    handler = new RequestExpenseVoucherUploadUrlHandler(
      accessServiceMock,
      voucherStorageMock,
    );
  });

  it('1. Genera sesión de subida exitosamente con parámetros válidos', async () => {
    const res = await handler.execute(
      new RequestExpenseVoucherUploadUrlCommand(
        'uid-finanzas',
        'comp-1',
        'branch-1',
        'application/pdf',
        'recibo-octubre.pdf',
        1024 * 500, // 500 KB
      ),
    );

    expect(res.documentId).toBe('doc-1234');
    expect(res.uploadUrl).toContain('doc-1234');
    expect(accessServiceMock.authorize).toHaveBeenCalledWith({
      firebaseUid: 'uid-finanzas',
      companyId: 'comp-1',
      branchId: 'branch-1',
      action: 'CREATE',
    });
    expect(voucherStorageMock.generateSignedUploadUrl).toHaveBeenCalledWith({
      companyId: 'comp-1',
      fileName: 'recibo-octubre.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024 * 500,
    });
  });

  it('2. Rechaza contentType no permitido con 422 InvalidExpenseVoucherError', async () => {
    await expect(
      handler.execute(
        new RequestExpenseVoucherUploadUrlCommand(
          'uid-finanzas',
          'comp-1',
          'branch-1',
          'application/zip',
          'factura.zip',
          1024,
        ),
      ),
    ).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    expect(voucherStorageMock.generateSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('3. Rechaza tamaño mayor a 12 MB con 422 InvalidExpenseVoucherError', async () => {
    await expect(
      handler.execute(
        new RequestExpenseVoucherUploadUrlCommand(
          'uid-finanzas',
          'comp-1',
          'branch-1',
          'image/png',
          'foto-pesada.png',
          13 * 1024 * 1024, // 13 MB
        ),
      ),
    ).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    expect(voucherStorageMock.generateSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('4. Lanza 403 ForbiddenException si el usuario no tiene permiso EXPENSE.CREATE', async () => {
    accessServiceMock.authorize.mockRejectedValue(
      new ForbiddenException('Tu rol no tiene permiso para realizar la accion CREATE'),
    );

    await expect(
      handler.execute(
        new RequestExpenseVoucherUploadUrlCommand(
          'uid-campo',
          'comp-1',
          'branch-1',
          'image/jpeg',
          'recibo.jpg',
          2048,
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(voucherStorageMock.generateSignedUploadUrl).not.toHaveBeenCalled();
  });
});
