import { GetFinancialKpisHandler } from './get-financial-kpis.handler';
import { GetFinancialKpisQuery } from './get-financial-kpis.query';
import { ExportReportHandler } from './export-report.handler';
import { ExportReportQuery } from './export-report.query';
import { resolveReportPeriod } from './reporting.utils';
import { FinancialExpensesAggregatorService } from '../services/financial-expenses-aggregator.service';
import { FinancialRevenueAggregatorService } from '../services/financial-revenue-aggregator.service';

/**
 * Pruebas unitarias de KPIs Financieros y Exportación CSV.
 * Fase 2:
 * - Ítem A: Visibilidad de gastos y Planilla condicionada a EXPENSE.READ (falla cerrado sin fallback).
 * - Ítem B: Ingreso real del alquiler desglosado en 5 líneas para alquileres cerrados con fecha de cierre real.
 * - Ítem C: Cruce por vehículo de ingresos desglosados y gastos (con EXPENSE.READ).
 */
function mocks() {
  const rentalDepositAgg = jest.fn().mockResolvedValue({ _sum: { originalAmount: 0, amount: 0 } });
  const rentalDepositAdjAgg = jest.fn().mockResolvedValue({ _sum: { originalAmount: 0, amount: 0 } });
  const prisma = {
    rentalDeposit: { aggregate: rentalDepositAgg },
    rentalDepositAdjustment: { aggregate: rentalDepositAdjAgg },
    rental: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    reservation: { count: jest.fn().mockResolvedValue(0) },
    rentalReturn: { count: jest.fn().mockResolvedValue(0) },
    vehicle: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    incident: { count: jest.fn().mockResolvedValue(0) },
    expense: { findMany: jest.fn().mockResolvedValue([]) },
    companyExpense: { findMany: jest.fn().mockResolvedValue([]) },
    airportServiceRequest: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const workContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: 'org',
      companyId: 'c1',
      branchId: 'b1',
      roleId: 'r',
    }),
  };
  const matrixAuth = {
    assertAllowed: jest.fn().mockResolvedValue(undefined),
    isAllowed: jest.fn().mockResolvedValue(true),
  };
  return { prisma, workContext, matrixAuth };
}

function createHandlers(
  m: ReturnType<typeof mocks>,
  mockRentalControl: any = {},
  mockVehicleMonthly: any = {},
) {
  const expensesAggregator = new FinancialExpensesAggregatorService(m.prisma as any);
  const revenueAggregator = new FinancialRevenueAggregatorService(m.prisma as any);
  const financialHandler = new GetFinancialKpisHandler(
    m.workContext as any,
    m.matrixAuth as any,
    m.prisma as any,
    expensesAggregator,
    revenueAggregator,
  );
  const mockAvailability = {
    checkAvailabilityBatch: jest.fn().mockResolvedValue(new Map()),
  };
  const exportHandler = new ExportReportHandler(
    m.workContext as any,
    m.matrixAuth as any,
    m.prisma as any,
    mockRentalControl,
    mockVehicleMonthly,
    expensesAggregator,
    revenueAggregator,
    mockAvailability as any,
  );
  return { financialHandler, exportHandler, expensesAggregator, revenueAggregator };
}

describe('GetFinancialKpisHandler — período e integraciones', () => {
  it('usa dateTo = 23:59:59.999 Lima en los filtros lte y devuelve fechas de Lima', async () => {
    const m = mocks();
    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.dateFrom).toBe('2026-10-01');
    expect(res.dateTo).toBe('2026-10-11');
    const releaseCall = m.prisma.rentalDepositAdjustment.aggregate.mock.calls.find(
      ([a]: any[]) => a.where.type === 'RELEASE',
    )!;
    expect(releaseCall[0].where.createdAt).toEqual({
      gte: new Date('2026-10-01T05:00:00.000Z'),
      lte: new Date('2026-10-12T04:59:59.999Z'),
    });
    expect(res.expenses).toBeDefined();
    expect(res.expenses!.totalExpenses).toBe(0);
    expect(res.expenses!.byCategory).toEqual([]);
    expect(res.expenses!.byVehicle).toEqual([]);
    expect(res.expenses!.netIncomeReferential).toBe(0);
  });

  it('SC-REP-GAS-PERM-01 (Fase 2 Ítem A corrección 1): falla cerrado llamando directamente a matrixAuth.isAllowed', async () => {
    const m = mocks();
    m.matrixAuth.isAllowed.mockResolvedValue(false);
    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(m.matrixAuth.isAllowed).toHaveBeenCalledWith('org', 'r', 'EXPENSE', 'READ', {
      companyId: 'c1',
      branchId: 'b1',
    });
    expect(res.expenses).toBeUndefined();
    expect(m.prisma.expense.findMany).not.toHaveBeenCalled();
    expect(m.prisma.companyExpense.findMany).not.toHaveBeenCalled();
  });

  it('SC-REP-REV-01 / SC-REP-REV-04 / SC-REP-REV-05 (Fase 2 Ítem B): desglose en 5 líneas para alquileres cerrados con fecha de cierre real', async () => {
    const m = mocks();
    // 1 alquiler cerrado con return.closedAt = 2026-10-05 (dentro del período)
    m.prisma.rental.findMany.mockResolvedValue([
      {
        id: 'alq-01',
        operatingCompanyId: 'c1',
        branchId: 'b1',
        reservationId: 'res-01',
        vehicleId: 'veh-01',
        planCode: 'NORMAL',
        status: 'CLOSED',
        startAt: new Date('2026-10-01T10:00:00Z'),
        expectedEndAt: new Date('2026-10-04T10:00:00Z'), // 3 días
        vehicle: {
          id: 'veh-01',
          plate: 'ABC-123',
          brand: 'Toyota',
          model: 'Hilux',
          dailyRate: 100,
          rateNormal: 100,
          ratePlus: 120,
          rateLibre: 150,
        },
        rentalReturn: {
          id: 'ret-01',
          closedAt: new Date('2026-10-05T12:00:00Z'),
          lateChargeAmount: 50,
          fuelPenaltyAmount: 30,
          immobilizationCharges: [{ id: 'imm-1', totalAmount: 70 }],
        },
        deposit: {
          id: 'dep-01',
          originalAmount: 1000,
          status: 'PARTIALLY_RETAINED',
          closedAt: new Date('2026-10-05T12:00:00Z'),
          adjustments: [{ id: 'adj-1', type: 'DISCOUNT', amount: 200, createdAt: new Date('2026-10-05T12:00:00Z') }],
        },
      },
    ]);

    m.prisma.airportServiceRequest.findMany.mockResolvedValue([
      {
        targetType: 'RENTAL',
        targetId: 'alq-01',
        additionalAmount: 80,
      },
    ]);

    m.prisma.rentalDeposit.aggregate.mockImplementation(({ where }: any) => {
      if (where.status === 'HELD') return Promise.resolve({ _sum: { originalAmount: 3000 } });
      if (where.status === 'RETAINED') return Promise.resolve({ _sum: { originalAmount: 0 } });
      return Promise.resolve({ _sum: { originalAmount: 0 } });
    });

    m.prisma.rentalDepositAdjustment.aggregate.mockImplementation(({ where }: any) => {
      if (where.type === 'RELEASE') return Promise.resolve({ _sum: { amount: 500 } });
      if (where.type === 'DISCOUNT') return Promise.resolve({ _sum: { amount: 200 } });
      return Promise.resolve({ _sum: { amount: 0 } });
    });

    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    // Desglose de 5 líneas:
    // planTariffAmount: 3 días * 100 = 300
    // lateFeeAmount: 50
    // fuelPenaltyAmount: 30
    // immobilizationAmount: 70
    // airportServiceAmount: 80
    // totalBillableRevenue: 300 + 50 + 30 + 70 + 80 = 530
    expect(res.kpis.revenueBreakdown).toEqual({
      planTariffAmount: 300,
      lateFeeAmount: 50,
      fuelPenaltyAmount: 30,
      immobilizationAmount: 70,
      airportServiceAmount: 80,
      totalBillableRevenue: 530,
      closedRentalsWithoutCloseDateCount: 0,
    });
    expect(res.kpis.rentalRevenue).toBe(530);

    // Garantías retenidas aparte
    expect(res.kpis.depositsRetained).toBe(0);
    expect(res.kpis.depositsPartiallyRetained).toBe(200);
    expect(res.kpis.netDepositsRetained).toBe(200);

    // Garantías en custodia y devueltas en bloque informativo
    expect(res.kpis.depositsHeld).toBe(3000);
    expect(res.kpis.depositsReturned).toBe(500);
  });

  it('SC-REP-REV-02: excluye alquileres cuya fecha de cierre real está fuera del período', async () => {
    const m = mocks();
    // Alquiler con closedAt en septiembre (fuera de octubre)
    m.prisma.rental.findMany.mockResolvedValue([
      {
        id: 'alq-sep',
        operatingCompanyId: 'c1',
        branchId: 'b1',
        vehicleId: 'veh-01',
        planCode: 'NORMAL',
        status: 'CLOSED',
        startAt: new Date('2026-09-20T10:00:00Z'),
        expectedEndAt: new Date('2026-09-23T10:00:00Z'),
        vehicle: {
          id: 'veh-01',
          plate: 'ABC-123',
          brand: 'Toyota',
          model: 'Hilux',
          dailyRate: 100,
        },
        rentalReturn: {
          id: 'ret-sep',
          closedAt: new Date('2026-09-25T12:00:00Z'),
          lateChargeAmount: 0,
          fuelPenaltyAmount: 0,
          immobilizationCharges: [],
        },
        deposit: null,
      },
    ]);

    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.kpis.rentalRevenue).toBe(0);
    expect(res.kpis.revenueBreakdown.totalBillableRevenue).toBe(0);
  });

  it('SC-REP-REV-03: contabiliza alquileres CLOSED sin fecha de cierre real en closedRentalsWithoutCloseDateCount', async () => {
    const m = mocks();
    m.prisma.rental.count.mockResolvedValue(2);
    m.prisma.rental.findMany.mockResolvedValue([]);

    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.kpis.revenueBreakdown.closedRentalsWithoutCloseDateCount).toBe(2);
  });

  it('SC-REP-VEH-01 / SC-REP-VEH-02 (Fase 2 Ítem C con EXPENSE.READ): cruce por vehículo con gastos e integración notarial', async () => {
    const m = mocks();
    // 1 alquiler del vehículo veh-01
    m.prisma.rental.findMany.mockResolvedValue([
      {
        id: 'alq-01',
        operatingCompanyId: 'c1',
        branchId: 'b1',
        vehicleId: 'veh-01',
        planCode: 'NORMAL',
        status: 'CLOSED',
        startAt: new Date('2026-10-01T10:00:00Z'),
        expectedEndAt: new Date('2026-10-03T10:00:00Z'), // 2 días = 200
        vehicle: {
          id: 'veh-01',
          plate: 'ABC-123',
          brand: 'Toyota',
          model: 'Hilux',
          dailyRate: 100,
        },
        rentalReturn: {
          id: 'ret-01',
          closedAt: new Date('2026-10-04T12:00:00Z'),
          lateChargeAmount: 40,
          fuelPenaltyAmount: 0,
          immobilizationCharges: [],
        },
        deposit: {
          id: 'dep-01',
          originalAmount: 1000,
          status: 'RETAINED',
          closedAt: new Date('2026-10-04T12:00:00Z'),
          adjustments: [],
        },
      },
    ]);

    // Gastos: gasto operativo en veh-01 (150) + trámite notarial del alquiler alq-01 en veh-01 (80)
    m.prisma.expense.findMany.mockResolvedValue([
      {
        id: 'exp-1',
        categoryId: 'cat-rep',
        category: { name: 'Repuestos', group: 'MANTENIMIENTO_VEHICULO' },
        amount: 150.0,
        vehicleId: 'veh-01',
        vehicle: { plate: 'ABC-123', brand: 'Toyota', model: 'Hilux' },
      },
    ]);
    m.prisma.companyExpense.findMany.mockResolvedValue([
      {
        id: 'notary-1',
        type: 'GASTO_NOTARIAL',
        amount: 80.0,
        rental: {
          vehicleId: 'veh-01',
          vehicle: { plate: 'ABC-123', brand: 'Toyota', model: 'Hilux' },
        },
      },
    ]);

    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.byVehicle).toHaveLength(1);
    const v1 = res.byVehicle[0];
    expect(v1.vehiclePlate).toBe('ABC-123');
    expect(v1.planTariffAmount).toBe(200);
    expect(v1.lateFeeAmount).toBe(40);
    expect(v1.rentalRevenue).toBe(240);
    expect(v1.retainedDeposits).toBe(1000);
    // Gastos: 150 (operativo) + 80 (notarial del alquiler) = 230
    expect(v1.expensesAmount).toBe(230);
    // Resultado neto referencial: 240 - 230 = 10
    expect(v1.netResultReferential).toBe(10);
  });

  it('SC-REP-VEH-03 (Fase 2 Ítem C sin EXPENSE.READ): omite columnas de gastos y resultado neto por vehículo', async () => {
    const m = mocks();
    m.matrixAuth.isAllowed.mockResolvedValue(false);
    m.prisma.rental.findMany.mockResolvedValue([
      {
        id: 'alq-01',
        operatingCompanyId: 'c1',
        branchId: 'b1',
        vehicleId: 'veh-01',
        planCode: 'NORMAL',
        status: 'CLOSED',
        startAt: new Date('2026-10-01T10:00:00Z'),
        expectedEndAt: new Date('2026-10-03T10:00:00Z'),
        vehicle: {
          id: 'veh-01',
          plate: 'ABC-123',
          brand: 'Toyota',
          model: 'Hilux',
          dailyRate: 100,
        },
        rentalReturn: {
          id: 'ret-01',
          closedAt: new Date('2026-10-04T12:00:00Z'),
          lateChargeAmount: 0,
          fuelPenaltyAmount: 0,
          immobilizationCharges: [],
        },
        deposit: null,
      },
    ]);

    const { financialHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await financialHandler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.byVehicle).toHaveLength(1);
    const v1 = res.byVehicle[0];
    expect(v1.rentalRevenue).toBe(200);
    expect(v1.expensesAmount).toBeUndefined();
    expect(v1.netResultReferential).toBeUndefined();
  });
});

describe('ExportReportHandler — período e integraciones', () => {
  it('nombra el archivo y el periodo con los días de Lima del rango', async () => {
    const m = mocks();
    const { exportHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await exportHandler.execute(new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'combined'));

    expect(res.filename).toBe('reporte-2026-10-01_2026-10-11.csv');
    expect(res.csv).toContain('"2026-10-01_2026-10-11"');
  });

  it('SC-REP-CSV-01 / SC-REP-CSV-02 (Fase 2 Ítem A corrección 3 e Ítem B): exportación CSV usa ingreso facturable real para Ingresos menos gastos', async () => {
    const m = mocks();
    // 1 alquiler cerrado con 500 de ingreso facturable real
    m.prisma.rental.findMany.mockResolvedValue([
      {
        id: 'alq-01',
        operatingCompanyId: 'c1',
        branchId: 'b1',
        vehicleId: 'veh-01',
        planCode: 'NORMAL',
        status: 'CLOSED',
        startAt: new Date('2026-10-01T10:00:00Z'),
        expectedEndAt: new Date('2026-10-06T10:00:00Z'), // 5 días * 100 = 500
        vehicle: {
          id: 'veh-01',
          plate: 'ABC-123',
          brand: 'Toyota',
          model: 'Hilux',
          dailyRate: 100,
        },
        rentalReturn: {
          id: 'ret-01',
          closedAt: new Date('2026-10-07T12:00:00Z'),
          lateChargeAmount: 0,
          fuelPenaltyAmount: 0,
          immobilizationCharges: [],
        },
        deposit: null,
      },
    ]);

    m.prisma.expense.findMany.mockResolvedValue([
      {
        id: 'exp-planilla',
        categoryId: 'cat-planilla',
        category: { name: 'Planilla', group: 'OTROS' },
        amount: 200.0,
        vehicleId: null,
        vehicle: null,
      },
    ]);

    const { exportHandler } = createHandlers(m);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });

    // Con EXPENSE.READ = true:
    m.matrixAuth.isAllowed.mockResolvedValue(true);
    const withExpenses = await exportHandler.execute(
      new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'financial'),
    );

    expect(withExpenses.csv).toContain('Ingresos totales por alquiler (facturable/devengado)');
    expect(withExpenses.csv).toContain('Tarifa de plan pactada');
    expect(withExpenses.csv).toContain('Total gastos (sin anulados)');
    expect(withExpenses.csv).toContain('Gasto categoria: Planilla');
    // Ingresos (500) menos gastos (200) = 300
    expect(withExpenses.csv).toContain('"Ingresos menos gastos (referencial)","300"');

    // Con EXPENSE.READ = false:
    m.matrixAuth.isAllowed.mockResolvedValue(false);
    m.prisma.expense.findMany.mockClear();
    const withoutExpenses = await exportHandler.execute(
      new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'financial'),
    );

    expect(withoutExpenses.csv).not.toContain('Total gastos');
    expect(withoutExpenses.csv).not.toContain('Planilla');
    expect(withoutExpenses.csv).not.toContain('Ingresos menos gastos');
    expect(m.prisma.expense.findMany).not.toHaveBeenCalled();
  });

  it('exporta control interno en CSV', async () => {
    const m = mocks();
    const mockRentalControl = {
      execute: jest.fn().mockResolvedValue({
        companyId: 'c1',
        month: '2026-10',
        totalRentals: 1,
        items: [
          {
            code: 'ALQ-123E4561',
            vehiclePlate: 'ABC-101',
            vehicleModel: 'Toyota Yaris',
            customerName: 'Juan Pérez',
            customerDocumentNumber: '12345678',
            customerContact: '+51999888777',
            daysCount: 3,
            startAt: '2026-10-01T10:00:00.000Z',
            endAt: '2026-10-04T10:00:00.000Z',
            rentalAmount: 480,
            depositAmount: 1000,
            totalCost: 480,
            paymentMethod: 'TRANSFERENCIA',
            planName: 'Plan Libre',
            observations: 'Sin observaciones',
          },
        ],
      }),
    };
    const { exportHandler } = createHandlers(m, mockRentalControl);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await exportHandler.execute(
      new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'rental_control', '2026-10'),
    );

    expect(res.filename).toBe('control-interno-2026-10.csv');
    expect(res.csv).toContain('ALQ-123E4561');
    expect(res.csv).toContain('Toyota Yaris');
    expect(res.csv).toContain('Juan Pérez');
  });

  it('exporta resumen mensual por vehículo en CSV', async () => {
    const m = mocks();
    const mockVehicleMonthly = {
      execute: jest.fn().mockResolvedValue({
        companyId: 'c1',
        month: '2026-10',
        totalVehicles: 2,
        vehicles: [
          {
            vehicleId: 'veh-1',
            plate: 'ABC-101',
            brand: 'Toyota',
            model: 'Yaris',
            rentalsCount: 1,
            rentals: [
              {
                code: 'ALQ-123E4561',
                customerName: 'Juan Pérez',
                startAt: '2026-10-01T10:00:00.000Z',
                endAt: '2026-10-04T10:00:00.000Z',
                actualReturnAt: '2026-10-04T11:00:00.000Z',
                planName: 'Plan Libre',
                observations: 'Devolución conforme',
              },
            ],
          },
          {
            vehicleId: 'veh-2',
            plate: 'XYZ-202',
            brand: 'Chevrolet',
            model: 'Spin',
            rentalsCount: 0,
            rentals: [],
          },
        ],
      }),
    };
    const { exportHandler } = createHandlers(m, {}, mockVehicleMonthly);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await exportHandler.execute(
      new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'vehicle_monthly', '2026-10'),
    );

    expect(res.filename).toBe('resumen-vehiculos-2026-10.csv');
    expect(res.csv).toContain('Toyota');
    expect(res.csv).toContain('ALQ-123E4561');
    expect(res.csv).toContain('Sin alquileres en el mes');
  });

  it('rechaza dateFrom posterior a dateTo con INVALID_DATE_RANGE', async () => {
    const m = mocks();
    const { exportHandler } = createHandlers(m);
    const { dateFrom } = resolveReportPeriod({ dateFrom: '2026-10-12', dateTo: '2026-10-12' });
    const { dateTo } = resolveReportPeriod({ dateFrom: '2026-10-11', dateTo: '2026-10-11' });
    await expect(
      exportHandler.execute(new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'combined')),
    ).rejects.toMatchObject({
      code: 'INVALID_DATE_RANGE',
    });
  });
});
