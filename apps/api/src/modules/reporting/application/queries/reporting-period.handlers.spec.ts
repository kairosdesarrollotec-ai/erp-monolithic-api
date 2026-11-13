import { GetFinancialKpisHandler } from './get-financial-kpis.handler';
import { GetFinancialKpisQuery } from './get-financial-kpis.query';
import { ExportReportHandler } from './export-report.handler';
import { ExportReportQuery } from './export-report.query';
import { resolveReportPeriod } from './reporting.utils';

/**
 * Los handlers financiero y de exportación filtran el período con [dateFrom, dateTo] inclusivo
 * (dateTo = fin del día Lima) y devuelven fechas de Lima; rechazan >90 días con RANGE_EXCEEDS_MAX.
 */
function mocks() {
  const agg = jest.fn().mockResolvedValue({ _sum: { originalAmount: 0, amount: 0 } });
  const prisma = {
    rentalDeposit: { aggregate: agg },
    rentalDepositAdjustment: { aggregate: agg },
    rental: { count: jest.fn().mockResolvedValue(0) },
    reservation: { count: jest.fn().mockResolvedValue(0) },
    rentalReturn: { count: jest.fn().mockResolvedValue(0) },
    vehicle: { count: jest.fn().mockResolvedValue(0) },
    incident: { count: jest.fn().mockResolvedValue(0) },
    expense: { findMany: jest.fn().mockResolvedValue([]) },
    companyExpense: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const workContext = {
    authorize: jest.fn().mockResolvedValue({ organizationId: 'org', companyId: 'c1', branchId: 'b1', roleId: 'r' }),
  };
  const matrixAuth = { assertAllowed: jest.fn().mockResolvedValue(undefined) };
  return { prisma, workContext, matrixAuth };
}

describe('GetFinancialKpisHandler — período', () => {
  it('usa dateTo = 23:59:59.999 Lima en los filtros lte y devuelve fechas de Lima', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    const handler = new GetFinancialKpisHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await handler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.dateFrom).toBe('2026-10-01');
    expect(res.dateTo).toBe('2026-10-11');
    const releaseCall = prisma.rentalDepositAdjustment.aggregate.mock.calls.find(
      ([a]: any[]) => a.where.type === 'RELEASE',
    )!;
    expect(releaseCall[0].where.createdAt).toEqual({
      gte: new Date('2026-10-01T05:00:00.000Z'),
      lte: new Date('2026-10-12T04:59:59.999Z'),
    });
    expect(res.expenses).toBeDefined();
    expect(res.expenses.totalExpenses).toBe(0);
    expect(res.expenses.byCategory).toEqual([]);
    expect(res.expenses.byVehicle).toEqual([]);
    expect(res.expenses.netIncomeReferential).toBe(0);
  });

  it('BR-GAS-010: suma gasto notarial y gasto manual en el mismo periodo sin duplicar', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    prisma.rentalDeposit.aggregate.mockResolvedValue({ _sum: { originalAmount: 500.0 } });
    prisma.expense.findMany.mockResolvedValue([
      {
        id: 'exp-1',
        categoryId: 'cat-rep',
        category: { name: 'Repuestos', group: 'MANTENIMIENTO_VEHICULO' },
        amount: 150.0,
        vehicleId: 'veh-1',
        vehicle: { plate: 'ABC-123' },
      },
    ]);
    prisma.companyExpense.findMany.mockResolvedValue([
      {
        id: 'notary-1',
        type: 'GASTO_NOTARIAL',
        amount: 80.0,
      },
    ]);
    const handler = new GetFinancialKpisHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await handler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo));

    expect(res.expenses.totalExpenses).toBe(230.0);
    expect(res.expenses.netIncomeReferential).toBe(270.0); // 500 - 230
    expect(res.expenses.byCategory).toHaveLength(2);
    expect(res.expenses.byCategory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ categoryName: 'Repuestos', amount: 150.0, count: 1 }),
        expect.objectContaining({ categoryName: 'Trámite notarial', amount: 80.0, count: 1 }),
      ]),
    );
    expect(res.expenses.byVehicle).toHaveLength(1);
    expect(res.expenses.byVehicle[0]).toEqual(
      expect.objectContaining({ vehiclePlate: 'ABC-123', amount: 150.0, count: 1 }),
    );
  });

  it('rechaza más de 90 días con RANGE_EXCEEDS_MAX sin consultar la base', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    const handler = new GetFinancialKpisHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-01-01', dateTo: '2026-04-01' });
    await expect(handler.execute(new GetFinancialKpisQuery('uid', 'c1', 'b1', dateFrom, dateTo))).rejects.toMatchObject({
      code: 'RANGE_EXCEEDS_MAX',
      httpStatus: 400,
    });
    expect(prisma.rentalDeposit.aggregate).not.toHaveBeenCalled();
    expect(workContext.authorize).not.toHaveBeenCalled();
  });
});

describe('ExportReportHandler — período', () => {
  it('nombra el archivo y el periodo con los días de Lima del rango', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    const handler = new ExportReportHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await handler.execute(new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'combined'));

    expect(res.filename).toBe('reporte-2026-10-01_2026-10-11.csv');
    expect(res.csv).toContain('"2026-10-01_2026-10-11"');
  });

  it('exporta control interno en CSV con nombre y cabeceras adecuadas', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    const mockRentalControl = {
      execute: jest.fn().mockResolvedValue({
        companyId: 'c1',
        month: '2026-10',
        totalCount: 1,
        items: [
          {
            code: 'ALQ-123E4561',
            vehiclePlate: 'ABC-101',
            vehicleModel: 'Toyota Yaris',
            customerName: 'Juan Pérez',
            customerDocumentNumber: '44556671',
            customerContact: '+51999888771',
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
    const handler = new ExportReportHandler(
      workContext as any,
      matrixAuth as any,
      prisma as any,
      mockRentalControl as any,
      {} as any,
    );
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await handler.execute(
      new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'rental_control', '2026-10'),
    );

    expect(res.filename).toBe('control-interno-2026-10.csv');
    expect(res.csv).toContain('ALQ-123E4561');
    expect(res.csv).toContain('Toyota Yaris');
    expect(res.csv).toContain('Juan Pérez');
  });

  it('exporta resumen mensual por vehículo en CSV', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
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
    const handler = new ExportReportHandler(
      workContext as any,
      matrixAuth as any,
      prisma as any,
      {} as any,
      mockVehicleMonthly as any,
    );
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-11' });
    const res = await handler.execute(
      new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'vehicle_monthly', '2026-10'),
    );

    expect(res.filename).toBe('resumen-vehiculos-2026-10.csv');
    expect(res.csv).toContain('Toyota');
    expect(res.csv).toContain('ALQ-123E4561');
    expect(res.csv).toContain('Sin alquileres en el mes');
  });

  it('rechaza dateFrom posterior a dateTo con INVALID_DATE_RANGE', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    const handler = new ExportReportHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom } = resolveReportPeriod({ dateFrom: '2026-10-12', dateTo: '2026-10-12' });
    const { dateTo } = resolveReportPeriod({ dateFrom: '2026-10-11', dateTo: '2026-10-11' });
    await expect(handler.execute(new ExportReportQuery('uid', 'c1', 'b1', dateFrom, dateTo, 'combined'))).rejects.toMatchObject({
      code: 'INVALID_DATE_RANGE',
    });
  });
});
