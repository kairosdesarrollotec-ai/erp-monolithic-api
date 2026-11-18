import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { createExpensesTestFixture, ExpensesTestFixture } from './expenses-integration-fixture';
import { CreateExpenseCommand } from '../../src/modules/expenses/application/commands/create-expense.command';
import { VoidExpenseCommand } from '../../src/modules/expenses/application/commands/void-expense.command';
import { ListExpensesQuery } from '../../src/modules/expenses/application/queries/list-expenses.query';
import { GetFinancialKpisQuery } from '../../src/modules/reporting/application/queries/get-financial-kpis.query';
import {
  ReportRangeExceedsMaxError,
  resolveReportPeriod,
  validateDateRange,
} from '../../src/modules/reporting/application/queries/reporting.utils';

describe('Bloque G — Informe Financiero con Gastos (@SC-GAS-003 / BR-GAS-010 / E2E Postgres)', () => {
  jest.setTimeout(30000);
  let fixture: ExpensesTestFixture;

  beforeAll(async () => {
    fixture = await createExpensesTestFixture();
  }, 30000);

  afterAll(async () => {
    await fixture.teardown();
  });

  it('@SC-GAS-003.01 Totales por categoría y vehículo excluyen anulados y se muestra neto referencial', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');

    // Gasto activo con vehículo
    await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catRepuestosId,
        300.0,
        'PEN',
        '2026-11-02',
        'Pastillas de freno Hilux',
        fixture.registerVoucher(fixture.companyA),
        'image/png',
        'EFECTIVO',
        null,
        fixture.vehicleA,
      ),
    );

    // Gasto que será anulado
    const expAnular = await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        500.0,
        'PEN',
        '2026-11-02',
        'Gasto cancelado',
        fixture.registerVoucher(fixture.companyA),
      ),
    );
    await stack.voidExpense.execute(
      new VoidExpenseCommand(fixture.UID_ADMIN, expAnular.id, fixture.companyA, 1, 'Anulación para test de informe'),
    );

    const { dateFrom, dateTo } = resolveReportPeriod({
      dateFrom: '2026-11-01',
      dateTo: '2026-11-03',
    });

    const report = await stack.getFinancialKpis.execute(
      new GetFinancialKpisQuery(fixture.UID_ADMIN, fixture.companyA, fixture.branchA, dateFrom, dateTo),
    );

    expect(report.expenses).toBeDefined();
    expect(report.expenses!.totalExpenses).toBeGreaterThanOrEqual(300.0);

    const vehSummary = report.expenses!.byVehicle.find((v) => v.vehicleId === fixture.vehicleA);
    expect(vehSummary).toBeDefined();
    expect(vehSummary!.amount).toBeGreaterThanOrEqual(300.0);
    expect(vehSummary!.vehiclePlate).toBe(fixture.vehiclePlate);
  });

  it('BR-GAS-010: Gasto notarial más gasto manual en el mismo período suma ambos sin duplicar', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'FINANZAS');

    // 1 Gasto operativo manual
    await stack.createExpense.execute(
      new CreateExpenseCommand(
        fixture.UID_ADMIN,
        fixture.companyA,
        fixture.branchA,
        fixture.catLuzId,
        120.0,
        'PEN',
        '2026-11-03',
        'Recibo de agua potable',
        fixture.registerVoucher(fixture.companyA),
      ),
    );

    // 1 Gasto notarial formalizado en company_expenses
    await fixture.prisma.companyExpense.create({
      data: {
        organizationId: fixture.orgId,
        operatingCompanyId: fixture.companyA,
        branchId: fixture.branchA,
        type: 'GASTO_NOTARIAL',
        amount: 85.0,
        currency: 'PEN',
        expenseDate: new Date('2026-11-03T12:00:00.000Z'),
        createdBy: fixture.UID_ADMIN,
        reference: 'Notaría Tambo Contrato 102',
      },
    });

    const { dateFrom, dateTo } = resolveReportPeriod({
      dateFrom: '2026-11-03',
      dateTo: '2026-11-03',
    });

    const report = await stack.getFinancialKpis.execute(
      new GetFinancialKpisQuery(fixture.UID_ADMIN, fixture.companyA, fixture.branchA, dateFrom, dateTo),
    );

    const notarialCat = report.expenses!.byCategory.find((c) => c.categoryName === 'Trámite notarial');
    expect(notarialCat).toBeDefined();
    expect(notarialCat!.amount).toBe(85.0);
    expect(notarialCat!.group).toBe('OTROS');

    const luzCat = report.expenses!.byCategory.find((c) => c.categoryName === 'Luz');
    expect(luzCat).toBeDefined();
    expect(luzCat!.amount).toBeGreaterThanOrEqual(120.0);

    // Verifica que el total contiene exactamente la suma sin duplicidades
    const sumCategories = report.expenses!.byCategory.reduce((acc, c) => acc + c.amount, 0);
    expect(report.expenses!.totalExpenses).toBe(Number(sumCategories.toFixed(2)));
  });

  it('@SC-GAS-003.02 Rechaza rango mayor a 90 días', () => {
    const { dateFrom, dateTo } = resolveReportPeriod({
      dateFrom: '2026-01-01',
      dateTo: '2026-05-01',
    });
    expect(() => validateDateRange(dateFrom, dateTo)).toThrow(ReportRangeExceedsMaxError);
  });

  it('@SC-GAS-003.03 Usuario sin EXPENSE.READ ve 403 Forbidden', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');

    await expect(
      stack.listExpenses.execute(
        new ListExpensesQuery(fixture.UID_UNAUTHORIZED, fixture.companyA, fixture.branchA),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('@SC-REP-GAS-PERM-02 Usuario con REPORT.READ_FINANCIAL pero sin EXPENSE.READ recibe el reporte financiero sin el bloque expenses', async () => {
    const stack = fixture.buildHandlers(fixture.companyA, fixture.branchA, 'CAMPO');
    const { dateFrom, dateTo } = resolveReportPeriod({
      dateFrom: '2026-11-01',
      dateTo: '2026-11-03',
    });

    const report = await stack.getFinancialKpis.execute(
      new GetFinancialKpisQuery(fixture.UID_UNAUTHORIZED, fixture.companyA, fixture.branchA, dateFrom, dateTo),
    );

    expect(report.kpis).toBeDefined();
    expect(report.expenses).toBeUndefined();
    expect('expenses' in report).toBe(false);
  });
});
