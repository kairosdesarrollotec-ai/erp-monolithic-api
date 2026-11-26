import { randomUUID } from 'crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { firstValueFrom, from, of } from 'rxjs';
import { createExpensesTestFixture, ExpensesTestFixture } from './expenses-integration-fixture';
import { CreateExpenseCommand } from '../../src/modules/expenses/application/commands/create-expense.command';
import { RequestExpenseVoucherUploadUrlCommand } from '../../src/modules/expenses/application/commands/request-expense-voucher-upload-url.command';
import { ListExpensesQuery } from '../../src/modules/expenses/application/queries/list-expenses.query';
import { IdempotencyInterceptor } from '../../src/common/http/idempotency.interceptor';
import { PrismaIdempotencyRepository } from '../../src/common/persistence/prisma-idempotency.repository';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import {
  ExpenseFutureDateError,
  ExpenseInvalidAmountError,
  ExpenseRequiredVehicleMissingError,
  ExpenseStorageUnavailableError,
  ExpenseStorageVerificationError,
  ExpenseVoucherNotFoundError,
  ExpenseVoucherRequiredError,
  InvalidExpenseVoucherError,
} from '../../src/modules/expenses/domain/expense-errors';
import { GcsExpenseVoucherService } from '../../src/modules/expenses/infrastructure/storage/gcs-expense-voucher.service';

describe('Bloque G — Registro de Gastos (@SC-GAS-001 / E2E Postgres)', () => {
  jest.setTimeout(30000);
  let fixture: ExpensesTestFixture;

  beforeAll(async () => {
    fixture = await createExpensesTestFixture();
  }, 30000);

  afterAll(async () => {
    await fixture.teardown();
  });

  it('@SC-GAS-001.01 Gasto de servicios con comprobante queda ACTIVE, en bandeja y suma en total', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const voucherDocId = fixture.registerVoucher(fixture.companyA);

    const created = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        180.5,
        'PEN',
        '2026-11-03',
        'Pago de suministro eléctrico sede Huancayo',
        voucherDocId,
        'image/jpeg',
        'TRANSFERENCIA',
        'OP-998877',
      ),
    );

    expect(created.id).toBeDefined();
    expect(created.status).toBe('ACTIVE');
    expect(created.amount).toBe(180.5);
    expect(created.version).toBe(1);

    const list = await stack.listExpenses.execute(
      new ListExpensesQuery(fixture.UID_ADMIN, fixture.companyA, fixture.branchA),
    );
    expect(list.items.some((i) => i.id === created.id)).toBe(true);
    expect(list.totalActiveAmount).toBeGreaterThanOrEqual(180.5);
  });

  it('@SC-GAS-001.07 Guarda el nombre de quien registró el gasto en DB (Postgres real)', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const voucherDocId = fixture.registerVoucher(fixture.companyA);

    await fixture.prisma.employee.create({
      data: {
        id: randomUUID(),
        organizationId: fixture.orgId,
        operatingCompanyId: fixture.companyA,
        branchId: fixture.branchA,
        fullName: 'Lucía Tesorería',
        documentType: 'DNI',
        documentNumber: `D${randomUUID().slice(0, 7)}`,
        areaId: 'area-fin',
        areaName: 'Finanzas',
        jobTitle: 'Tesorera',
        hireDate: new Date('2025-01-01'),
        firebaseUid: 'uid-tesorera-1',
      },
    });

    const created = await stack.createExpense.execute(
      new CreateExpenseCommand(
        'uid-tesorera-1',
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        150.0,
        'PEN',
        '2026-11-03',
        'Pago de internet oficina',
        voucherDocId,
        'image/jpeg',
      ),
    );

    expect(created.createdByName).toBe('Lucía Tesorería');
    expect(created.updatedByName).toBe('Lucía Tesorería');

    const dbRow = await fixture.prisma.expense.findUnique({
      where: { id: created.id },
    });
    expect(dbRow?.createdByName).toBe('Lucía Tesorería');
    expect(dbRow?.updatedByName).toBe('Lucía Tesorería');
  });

  it('@SC-GAS-001.02 Gasto de mantenimiento exige vehículo', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const voucherDocId = fixture.registerVoucher(fixture.companyA);
    await expect(
      stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          fixture.catRepuestosId,
          320.0,
          'PEN',
          '2026-11-03',
          'Filtro de aceite y bujías',
          voucherDocId,
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseRequiredVehicleMissingError);
  });

  it('@SC-GAS-001.03 Gasto sin comprobante es rechazado', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    await expect(
      stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          fixture.catLuzId,
          100.0,
          'PEN',
          '2026-11-03',
          'Recibo sin voucher',
          '',
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseVoucherRequiredError);
  });

  it('@SC-GAS-001.04 Fecha posterior a hoy en Lima es rechazada', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const voucherDocId = fixture.registerVoucher(fixture.companyA);
    await expect(
      stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          fixture.catLuzId,
          100.0,
          'PEN',
          '2026-11-04',
          'Gasto de mañana',
          voucherDocId,
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseFutureDateError);
  });

  it('400 monto <= 0 rechazado con EXPENSE_INVALID_AMOUNT', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const voucherDocId = fixture.registerVoucher(fixture.companyA);
    await expect(
      stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          fixture.catLuzId,
          0,
          'PEN',
          '2026-11-03',
          'Monto cero inválido',
          voucherDocId,
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseInvalidAmountError);
  });

  it('403 Forbidden al crear gasto si el rol no tiene EXPENSE.CREATE', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');
    const voucherDocId = fixture.registerVoucher(fixture.companyA);
    await expect(
      stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_UNAUTHORIZED,
          fixture.companyA,
          fixture.branchA,
          fixture.catLuzId,
          50.0,
          'PEN',
          '2026-11-03',
          'Intento sin permiso',
          voucherDocId,
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('Idempotencia en POST /expenses: replay devuelve la misma respuesta sin duplicar; clave distinta da conflicto', async () => {
    const ps = fixture.prisma as unknown as PrismaService;
    const idempotencyRepo = new PrismaIdempotencyRepository(ps);
    const interceptor = new IdempotencyInterceptor(idempotencyRepo);
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');

    const idempotencyKey = `idemp-gas-${randomUUID()}`;
    const voucherDocId = fixture.registerVoucher(fixture.companyA);
    const bodyA = {
      companyId: fixture.companyA,
      branchId: fixture.branchA,
      categoryId: fixture.catLuzId,
      amount: 75.0,
      currency: 'PEN',
      expenseDate: '2026-11-03',
      description: 'Gasto idempotente A',
      voucherDocumentId: voucherDocId,
    };

    let executionCount = 0;
    const executeCall = async () => {
      executionCount++;
      return stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          bodyA.companyId,
          bodyA.branchId,
          bodyA.categoryId,
          bodyA.amount,
          bodyA.currency,
          bodyA.expenseDate,
          bodyA.description,
          bodyA.voucherDocumentId,
        ),
      );
    };

    const buildHttpCtx = (body: any) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({
            headers: { 'idempotency-key': idempotencyKey },
            firebaseUid: fixture.UID_ADMIN,
            method: 'POST',
            originalUrl: '/expenses',
            body,
          }),
          getResponse: () => ({ statusCode: 201 }),
        }),
      } as any);

    // 1ra ejecución
    const next1 = { handle: () => from(executeCall()) };
    const res1 = await firstValueFrom(await interceptor.intercept(buildHttpCtx(bodyA), next1 as any));
    expect(res1.id).toBeDefined();
    expect(executionCount).toBe(1);

    // 2da ejecución (replay idéntico con misma Idempotency-Key y mismo body)
    const next2 = { handle: jest.fn() };
    const res2 = await firstValueFrom(await interceptor.intercept(buildHttpCtx(bodyA), next2 as any));
    expect(res2.id).toBe(res1.id);
    expect(next2.handle).not.toHaveBeenCalled();
    expect(executionCount).toBe(1); // Cero llamadas al handler en replay

    // 3ra ejecución con misma Idempotency-Key pero cuerpo DISTINTO -> 409 ConflictException
    const bodyB = { ...bodyA, amount: 999.0, description: 'Gasto cambiado con misma clave' };
    const next3 = { handle: jest.fn() };
    await expect(
      interceptor.intercept(buildHttpCtx(bodyB), next3 as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('Subida y Validación de Comprobante de Gastos (@SC-GAS-005)', () => {
    it('Generación de URL de subida firmada con éxito (201)', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      const res = await stack.requestVoucherUploadUrl.execute(
        new RequestExpenseVoucherUploadUrlCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          'image/jpeg',
          'factura-luz.jpg',
          1024 * 500, // 500 KB
        ),
      );

      expect(res.documentId).toBeDefined();
      expect(typeof res.documentId).toBe('string');
      expect(res.uploadUrl).toBeDefined();
      expect(res.uploadUrl).toContain(res.documentId);
      expect(res.uploadUrl).toContain(fixture.companyA);
      expect(res.expiresAt).toBeInstanceOf(Date);
      expect(res.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('422 al solicitar subida con contentType no permitido (ej. application/zip)', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      await expect(
        stack.requestVoucherUploadUrl.execute(
          new RequestExpenseVoucherUploadUrlCommand(
            fixture.UID_ADMIN,
            fixture.companyA,
            fixture.branchA,
            'application/zip',
            'comprobante.zip',
            2048,
          ),
        ),
      ).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    });

    it('422 al solicitar subida con tamaño superior a 12 MB (ej. 15 MB)', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      await expect(
        stack.requestVoucherUploadUrl.execute(
          new RequestExpenseVoucherUploadUrlCommand(
            fixture.UID_ADMIN,
            fixture.companyA,
            fixture.branchA,
            'application/pdf',
            'pesado.pdf',
            15 * 1024 * 1024,
          ),
        ),
      ).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    });

    it('403 Forbidden al solicitar URL de subida sin permiso EXPENSE.CREATE', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');
      await expect(
        stack.requestVoucherUploadUrl.execute(
          new RequestExpenseVoucherUploadUrlCommand(
            fixture.UID_UNAUTHORIZED,
            fixture.companyA,
            fixture.branchA,
            'image/jpeg',
            'factura.jpg',
            1024,
          ),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('422 EXPENSE_VOUCHER_NOT_FOUND al crear gasto con documentId inexistente', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      const nonexistentDocId = randomUUID();

      await expect(
        stack.createExpense.execute(
          new CreateExpenseCommand(
            fixture.UID_ADMIN,
            fixture.companyA,
            fixture.branchA,
            fixture.catLuzId,
            120.0,
            'PEN',
            '2026-11-03',
            'Gasto con comprobante inexistente',
            nonexistentDocId,
          ),
        ),
      ).rejects.toBeInstanceOf(ExpenseVoucherNotFoundError);
    });

    it('422 EXPENSE_VOUCHER_NOT_FOUND al intentar usar comprobante perteneciente a otra empresa', async () => {
      const stackB = fixture.buildHandlers(fixture.companyB, fixture.branchB, 'FINANZAS');
      // Subido en Empresa B
      const voucherEmpresaB = await stackB.requestVoucherUploadUrl.execute(
        new RequestExpenseVoucherUploadUrlCommand(
          fixture.UID_ADMIN,
          fixture.companyB,
          fixture.branchB,
          'application/pdf',
          'factura-b.pdf',
          2048,
        ),
      );
      // Simular subida en disco bajo empresa B
      fixture.registerVoucher(fixture.companyB, voucherEmpresaB.documentId, {
        sizeBytes: 2048,
        contentType: 'application/pdf',
      });

      // Intento de consumo en Empresa A
      const stackA = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      await expect(
        stackA.createExpense.execute(
          new CreateExpenseCommand(
            fixture.UID_ADMIN,
            fixture.companyA,
            fixture.branchA,
            fixture.catLuzId,
            150.0,
            'PEN',
            '2026-11-03',
            'Intento de usar voucher de otra empresa',
            voucherEmpresaB.documentId,
          ),
        ),
      ).rejects.toBeInstanceOf(ExpenseVoucherNotFoundError);
    });

    it('Creación exitosa de gasto con comprobante previamente subido mediante upload-url (201)', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      const uploadRes = await stack.requestVoucherUploadUrl.execute(
        new RequestExpenseVoucherUploadUrlCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          'image/png',
          'comprobante-valido.png',
          50000,
        ),
      );

      expect(uploadRes.headers).toEqual({ 'x-goog-content-length-range': '1,12582912' });

      // Simular que el cliente completó la subida en el almacenamiento de la empresa
      fixture.registerVoucher(fixture.companyA, uploadRes.documentId, {
        sizeBytes: 50000,
        contentType: 'image/png',
      });

      const created = await stack.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          fixture.catLuzId,
          230.0,
          'PEN',
          '2026-11-03',
          'Gasto con comprobante válido',
          uploadRes.documentId,
          'image/png',
          'EFECTIVO',
          'OP-EF-1234',
        ),
      );

      expect(created.id).toBeDefined();
      expect(created.voucherDocumentId).toBe(uploadRes.documentId);
      expect(created.status).toBe('ACTIVE');
    });

    it('F-1: sin credenciales y sin modo local explícito => 503 EXPENSE_STORAGE_UNAVAILABLE', async () => {
      const savedLocal = process.env.LOCAL_STORAGE_ENABLED;
      try {
        process.env.LOCAL_STORAGE_ENABLED = 'false';
        const unconfiguredService = new GcsExpenseVoucherService();

        await expect(
          unconfiguredService.generateSignedUploadUrl({
            companyId: fixture.companyA,
            fileName: 'recibo.pdf',
            contentType: 'application/pdf',
            sizeBytes: 1024,
          }),
        ).rejects.toBeInstanceOf(ExpenseStorageUnavailableError);

        await expect(
          unconfiguredService.exists({
            companyId: fixture.companyA,
            voucherDocumentId: randomUUID(),
          }),
        ).rejects.toBeInstanceOf(ExpenseStorageUnavailableError);
      } finally {
        process.env.LOCAL_STORAGE_ENABLED = savedLocal;
      }
    });

    it('F-2: fallo de infraestructura de GCS en exists => 503 EXPENSE_STORAGE_VERIFICATION_FAILED (nunca VOUCHER_NOT_FOUND)', async () => {
      const fakeGcsService = new GcsExpenseVoucherService();
      // Forzar que el servicio simule que GCS está activo pero falla con error de red
      (fakeGcsService as any).storage = {
        bucket: () => ({
          file: () => ({
            exists: async () => {
              throw new Error('GCS connection timeout / 503 backend unavailable');
            },
            getMetadata: async () => {
              throw new Error('GCS connection timeout / 503 backend unavailable');
            },
          }),
        }),
      };
      (fakeGcsService as any).bucketName = 'test-bucket';

      await expect(
        fakeGcsService.exists({
          companyId: fixture.companyA,
          voucherDocumentId: randomUUID(),
        }),
      ).rejects.toBeInstanceOf(ExpenseStorageVerificationError);
    });

    it('F-3: rechazo en create-expense si el archivo subido en storage excede 12 MB (422 INVALID_EXPENSE_VOUCHER)', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      const heavyVoucherId = randomUUID();
      fixture.registerVoucher(fixture.companyA, heavyVoucherId, {
        sizeBytes: 15 * 1024 * 1024, // 15 MB
        contentType: 'application/pdf',
      });

      await expect(
        stack.createExpense.execute(
          new CreateExpenseCommand(
            fixture.UID_ADMIN,
            fixture.companyA,
            fixture.branchA,
            fixture.catLuzId,
            150.0,
            'PEN',
            '2026-11-03',
            'Gasto con comprobante de 15 MB',
            heavyVoucherId,
          ),
        ),
      ).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    });

    it('F-3/F-6: rechazo en create-expense si el tipo real en storage no está permitido (422 INVALID_EXPENSE_VOUCHER)', async () => {
      const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
      const zipVoucherId = randomUUID();
      fixture.registerVoucher(fixture.companyA, zipVoucherId, {
        sizeBytes: 2048,
        contentType: 'application/zip',
      });

      await expect(
        stack.createExpense.execute(
          new CreateExpenseCommand(
            fixture.UID_ADMIN,
            fixture.companyA,
            fixture.branchA,
            fixture.catLuzId,
            150.0,
            'PEN',
            '2026-11-03',
            'Gasto con comprobante ZIP real',
            zipVoucherId,
            'image/jpeg', // El cliente mintió diciendo que era jpeg
          ),
        ),
      ).rejects.toBeInstanceOf(InvalidExpenseVoucherError);
    });
  });
});
