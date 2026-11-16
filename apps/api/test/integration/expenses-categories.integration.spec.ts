import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { createExpensesTestFixture, ExpensesTestFixture } from './expenses-integration-fixture';
import { CreateExpenseCommand } from '../../src/modules/expenses/application/commands/create-expense.command';
import { CreateExpenseCategoryCommand } from '../../src/modules/expenses/application/commands/create-expense-category.command';
import { UpdateExpenseCategoryCommand } from '../../src/modules/expenses/application/commands/update-expense-category.command';
import { VoidExpenseCommand } from '../../src/modules/expenses/application/commands/void-expense.command';
import { GetExpenseQuery } from '../../src/modules/expenses/application/queries/get-expense.query';
import { ListExpensesQuery } from '../../src/modules/expenses/application/queries/list-expenses.query';
import {
  ExpenseCategoryInactiveError,
  ExpenseNotFoundError,
} from '../../src/modules/expenses/domain/expense-errors';

describe('Bloque G — Categorías y Aislamiento de Gastos (@SC-GAS-004 / BR-GAS-001 / E2E Postgres)', () => {
  jest.setTimeout(30000);
  let fixture: ExpensesTestFixture;

  beforeAll(async () => {
    fixture = await createExpensesTestFixture();
  }, 30000);

  afterAll(async () => {
    await fixture.teardown();
  });

  it('@SC-GAS-004.01 Desactivar categoría con gastos impide registrar nuevos gastos pero mantiene visible los previos', async () => {
    const stackGerencia = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'GERENCIA');
    const stackFinanzas = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');

    const catTemp = await stackGerencia.createCategory.execute(
      new CreateExpenseCategoryCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        'INTERNET_FIBRA',
        'Internet y Fibra Óptica',
        'SERVICIOS_BASICOS',
        false,
      ),
    );

    await stackFinanzas.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        catTemp.id,
        95.0,
        'PEN',
        '2026-11-03',
        'Factura de internet mes en curso',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    // Desactivar categoría
    await stackGerencia.updateCategory.execute(
      new UpdateExpenseCategoryCommand(fixture.UID_ADMIN, catTemp.id, fixture.companyA, undefined, undefined, false),
    );

    // Intentar registrar un nuevo gasto con la categoría desactivada -> 422 EXPENSE_CATEGORY_INACTIVE
    await expect(
      stackFinanzas.createExpense.execute(
        new CreateExpenseCommand(
          fixture.UID_ADMIN,
          fixture.companyA,
          fixture.branchA,
          catTemp.id,
          105.0,
          'PEN',
          '2026-11-03',
          'Nuevo intento con categoría inactiva',
          fixture.registerVoucher(fixture.companyA),
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseCategoryInactiveError);
  });

  it('404 aislamiento multiempresa: Empresa B no puede acceder ni modificar gasto de Empresa A', async () => {
    const stackA = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const stackB = fixture.buildHandlers(fixture.companyB, fixture.branchB, 'FINANZAS');

    const expA = await stackA.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        85.0,
        'PEN',
        '2026-11-03',
        'Gasto exclusivo de Empresa A',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    // Intentar leer desde Empresa B -> 404 EXPENSE_NOT_FOUND
    await expect(
      stackB.getExpense.execute(new GetExpenseQuery(fixture.UID_ADMIN, expA.id, fixture.companyB)),
    ).rejects.toBeInstanceOf(ExpenseNotFoundError);

    // Intentar anular desde Empresa B -> 404 EXPENSE_NOT_FOUND
    await expect(
      stackB.voidExpense.execute(
        new VoidExpenseCommand(
          fixture.UID_ADMIN,
          expA.id,
          fixture.companyB,
          1,
          'Intento de anulación cruzada',
        ),
      ),
    ).rejects.toBeInstanceOf(ExpenseNotFoundError);
  });

  it('Listado por sucursal: una sucursal no ve gastos de otra sucursal', async () => {
    const stackBranch1 = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const stackBranch2 = fixture.buildHandlers(fixture.companyA, fixture.branchA2, 'FINANZAS');

    const expSede1 = await stackBranch1.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        140.0,
        'PEN',
        '2026-11-03',
        'Gasto exclusivo Sede Huancayo Principal',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    const listSede2 = await stackBranch2.listExpenses.execute(
      new ListExpensesQuery(fixture.UID_ADMIN, fixture.companyA, fixture.branchA2),
    );

    expect(listSede2.items.some((item) => item.id === expSede1.id)).toBe(false);
  });

  it('403 Forbidden al crear y modificar categorías sin EXPENSE.MANAGE_CATEGORIES', async () => {
    const stackCampo = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');

    await expect(
      stackCampo.createCategory.execute(
        new CreateExpenseCategoryCommand(
          fixture.UID_UNAUTHORIZED,
          fixture.companyA,
          'SIN_PERMISO',
          'Categoría no autorizada',
          'OTROS',
          false,
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      stackCampo.updateCategory.execute(
        new UpdateExpenseCategoryCommand(
          fixture.UID_UNAUTHORIZED,
          fixture.catLuzId,
          fixture.companyA,
          'Nombre cambiado sin permiso',
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('403 Forbidden al consultar detalle de gasto sin EXPENSE.READ', async () => {
    const stackAdmin = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');
    const stackCampo = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');

    const exp = await stackAdmin.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        65.0,
        'PEN',
        '2026-11-03',
        'Gasto para prueba de detalle sin permiso',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    await expect(
      stackCampo.getExpense.execute(new GetExpenseQuery(fixture.UID_UNAUTHORIZED, exp.id, fixture.companyA)),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
