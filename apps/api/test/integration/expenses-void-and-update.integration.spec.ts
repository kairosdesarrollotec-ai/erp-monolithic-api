import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { createExpensesTestFixture, ExpensesTestFixture } from './expenses-integration-fixture';
import { CreateExpenseCommand } from '../../src/modules/expenses/application/commands/create-expense.command';
import { UpdateExpenseCommand } from '../../src/modules/expenses/application/commands/update-expense.command';
import { VoidExpenseCommand } from '../../src/modules/expenses/application/commands/void-expense.command';
import { ListExpensesQuery } from '../../src/modules/expenses/application/queries/list-expenses.query';
import { parseVersionIfMatch } from '../../src/common/http/etag';
import { IfMatchRequiredError } from '../../src/modules/reservations/domain/reservation-errors';
import {
  ExpenseAlreadyVoidedError,
  ExpenseVersionConflictError,
  ExpenseVoidReasonInvalidError,
} from '../../src/modules/expenses/domain/expense-errors';

describe('Bloque G — Anulación y Actualización de Gastos (@SC-GAS-002 / E2E Postgres)', () => {
  jest.setTimeout(30000);
  let fixture: ExpensesTestFixture;

  beforeAll(async () => {
    fixture = await createExpensesTestFixture();
  }, 30000);

  afterAll(async () => {
    await fixture.teardown();
  });

  it('@SC-GAS-002.01 Anulación con motivo >= 5 caracteres pasa a VOIDED y deja de sumar en totalActiveAmount', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');

    const created = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        250.0,
        'PEN',
        '2026-11-03',
        'Gasto que será anulado por error de digitación',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    const beforeVoid = await stack.listExpenses.execute(
      new ListExpensesQuery(fixture.UID_ADMIN, fixture.companyA, fixture.branchA),
    );
    const activeAmountBefore = beforeVoid.totalActiveAmount;

    const voided = await stack.voidExpense.execute(
      new VoidExpenseCommand(
        fixture.UID_ADMIN,
        created.id,
        fixture.companyA,
        1,
        'Monto digitado erróneamente en ventanilla; se reemplazará por el correcto',
      ),
    );

    expect(voided.status).toBe('VOIDED');
    expect(voided.voidReason).toContain('Monto digitado erróneamente');
    expect(voided.voidedBy).toBe(fixture.UID_ADMIN);
    expect(voided.voidedAt).toBeDefined();
    expect(voided.version).toBe(2);

    const afterVoid = await stack.listExpenses.execute(
      new ListExpensesQuery(fixture.UID_ADMIN, fixture.companyA, fixture.branchA),
    );
    expect(afterVoid.totalActiveAmount).toBe(
      Number((activeAmountBefore - 250.0).toFixed(2)),
    );
  });

  it('@SC-GAS-002.02 Rechaza anulación sin motivo suficiente (< 5 caracteres)', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const created = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        100.0,
        'PEN',
        '2026-11-03',
        'Gasto para prueba de motivo corto',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    await expect(
      stack.voidExpense.execute(
        new VoidExpenseCommand(fixture.UID_ADMIN, created.id, fixture.companyA, 1, 'err'),
      ),
    ).rejects.toBeInstanceOf(ExpenseVoidReasonInvalidError);
  });

  it('@SC-GAS-002.03 Corregir monto directamente no es admitido (PATCH solo datos menores)', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const created = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        90.0,
        'PEN',
        '2026-11-03',
        'Descripción inicial',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    const updated = await stack.updateExpense.execute(
      new UpdateExpenseCommand(
        fixture.UID_ADMIN,
        created.id,
        fixture.companyA,
        created.version,
        'Descripción corregida para auditoría',
        'Luz del Sur S.A.A.',
        'YAPE',
        'OP-112233',
      ),
    );

    expect(updated.description).toBe('Descripción corregida para auditoría');
    expect(updated.provider).toBe('Luz del Sur S.A.A.');
    expect(updated.paymentMethod).toBe('YAPE');
    expect(updated.paymentOperationNumber).toBe('OP-112233');
    expect(updated.amount).toBe(90.0); // Monto permanece inmutable
    expect(updated.version).toBe(2);
  });

  it('409 doble anulación rechazada con EXPENSE_ALREADY_VOIDED', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const exp = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        60.0,
        'PEN',
        '2026-11-03',
        'Gasto para doble anulación',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    await stack.voidExpense.execute(
      new VoidExpenseCommand(
        fixture.UID_ADMIN,
        exp.id,
        fixture.companyA,
        1,
        'Primera anulación válida',
      ),
    );

    await expect(
      stack.voidExpense.execute(
        new VoidExpenseCommand(
          fixture.UID_ADMIN,
          exp.id,
          fixture.companyA,
          2,
          'Segunda anulación inválida',
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseAlreadyVoidedError);
  });

  it('412 conflicto de versión optimista (If-Match)', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const exp = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        110.0,
        'PEN',
        '2026-11-03',
        'Gasto para prueba de versión optimista',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    await expect(
      stack.updateExpense.execute(
        new UpdateExpenseCommand(
          fixture.UID_ADMIN,
          exp.id,
          fixture.companyA,
          999, // Versión obsoleta o incorrecta
          'Descripción con versión desfasada',
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseVersionConflictError);
  });

  it('428 Precondition Required al intentar actualizar o anular sin If-Match', () => {
    expect(() => parseVersionIfMatch(undefined)).toThrow(IfMatchRequiredError);
    expect(() => parseVersionIfMatch('')).toThrow(IfMatchRequiredError);
    expect(() => parseVersionIfMatch('   ')).toThrow(IfMatchRequiredError);
  });

  it('403 Forbidden al anular gasto si el rol no tiene EXPENSE.VOID', async () => {
    const stackAdmin = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const stackCampo = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');

    const exp = await stackAdmin.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        70.0,
        'PEN',
        '2026-11-03',
        'Gasto para prueba de permiso de anulación',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    await expect(
      stackCampo.voidExpense.execute(
        new VoidExpenseCommand(
          fixture.UID_UNAUTHORIZED,
          exp.id,
          fixture.companyA,
          exp.version,
          'Intento de anulación sin permiso',
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
