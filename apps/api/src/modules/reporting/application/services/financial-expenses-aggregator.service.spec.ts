import { FinancialExpensesAggregatorService } from './financial-expenses-aggregator.service';

describe('FinancialExpensesAggregatorService (F-03)', () => {
  let service: FinancialExpensesAggregatorService;
  let prismaMock: any;

  const defaultInput = {
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    dateFrom: new Date('2026-10-01T05:00:00.000Z'),
    dateTo: new Date('2026-10-31T04:59:59.999Z'),
    rentalRevenue: 1000.0,
  };

  beforeEach(() => {
    prismaMock = {
      expense: { findMany: jest.fn() },
      companyExpense: { findMany: jest.fn() },
    };
    service = new FinancialExpensesAggregatorService(prismaMock);
  });

  it('1. Sin gastos: retorna totales en cero, listas vacías y netIncomeReferential igual a rentalRevenue', async () => {
    prismaMock.expense.findMany.mockResolvedValue([]);
    prismaMock.companyExpense.findMany.mockResolvedValue([]);

    const result = await service.aggregate(defaultInput);

    expect(result.totalExpenses).toBe(0);
    expect(result.byCategory).toEqual([]);
    expect(result.byVehicle).toEqual([]);
    expect(result.netIncomeReferential).toBe(1000.0);
  });

  it('2. Solo gastos notariales: agrupa en Trámite notarial bajo grupo OTROS', async () => {
    prismaMock.expense.findMany.mockResolvedValue([]);
    prismaMock.companyExpense.findMany.mockResolvedValue([
      {
        id: 'notary-1',
        amount: 85.5,
        currency: 'PEN',
        type: 'GASTO_NOTARIAL',
      },
      {
        id: 'notary-2',
        amount: 50.0,
        currency: 'PEN',
        type: 'GASTO_NOTARIAL',
      },
    ]);

    const result = await service.aggregate(defaultInput);

    expect(result.totalExpenses).toBe(135.5);
    expect(result.netIncomeReferential).toBe(864.5); // 1000 - 135.5
    expect(result.byCategory).toHaveLength(1);
    expect(result.byCategory[0]).toEqual({
      categoryId: '00000000-0000-0000-0000-000000000001',
      categoryName: 'Trámite notarial',
      group: 'OTROS',
      amount: 135.5,
      count: 2,
    });
    expect(result.byVehicle).toEqual([]);
  });

  it('3. Solo gastos manuales: agrupa por categoría y por vehículo', async () => {
    prismaMock.expense.findMany.mockResolvedValue([
      {
        id: 'exp-1',
        categoryId: 'cat-rep',
        category: { name: 'Repuestos', group: 'MANTENIMIENTO_VEHICULO' },
        amount: 200.0,
        currency: 'PEN',
        vehicleId: 'veh-1',
        vehicle: { plate: 'ABC-123' },
      },
      {
        id: 'exp-2',
        categoryId: 'cat-rep',
        category: { name: 'Repuestos', group: 'MANTENIMIENTO_VEHICULO' },
        amount: 150.0,
        currency: 'PEN',
        vehicleId: 'veh-1',
        vehicle: { plate: 'ABC-123' },
      },
      {
        id: 'exp-3',
        categoryId: 'cat-luz',
        category: { name: 'Luz', group: 'SERVICIOS_BASICOS' },
        amount: 100.0,
        currency: 'PEN',
        vehicleId: null,
        vehicle: null,
      },
    ]);
    prismaMock.companyExpense.findMany.mockResolvedValue([]);

    const result = await service.aggregate(defaultInput);

    expect(result.totalExpenses).toBe(450.0);
    expect(result.netIncomeReferential).toBe(550.0); // 1000 - 450
    expect(result.byCategory).toHaveLength(2);
    expect(result.byCategory).toEqual(
      expect.arrayContaining([
        {
          categoryId: 'cat-rep',
          categoryName: 'Repuestos',
          group: 'MANTENIMIENTO_VEHICULO',
          amount: 350.0,
          count: 2,
        },
        {
          categoryId: 'cat-luz',
          categoryName: 'Luz',
          group: 'SERVICIOS_BASICOS',
          amount: 100.0,
          count: 1,
        },
      ]),
    );
    expect(result.byVehicle).toHaveLength(1);
    expect(result.byVehicle[0]).toEqual({
      vehicleId: 'veh-1',
      vehiclePlate: 'ABC-123',
      amount: 350.0,
      count: 2,
    });
  });

  it('4. Mezcla manuales + notariales: suma ambos sin duplicidades', async () => {
    prismaMock.expense.findMany.mockResolvedValue([
      {
        id: 'exp-1',
        categoryId: 'cat-comb',
        category: { name: 'Combustible', group: 'MANTENIMIENTO_VEHICULO' },
        amount: 180.0,
        currency: 'PEN',
        vehicleId: 'veh-2',
        vehicle: { plate: 'XYZ-789' },
      },
    ]);
    prismaMock.companyExpense.findMany.mockResolvedValue([
      {
        id: 'not-1',
        amount: 70.0,
        currency: 'PEN',
        type: 'GASTO_NOTARIAL',
      },
    ]);

    const result = await service.aggregate(defaultInput);

    expect(result.totalExpenses).toBe(250.0);
    expect(result.netIncomeReferential).toBe(750.0);
    expect(result.byCategory).toHaveLength(2);
    expect(result.byCategory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ categoryName: 'Combustible', amount: 180.0 }),
        expect.objectContaining({ categoryName: 'Trámite notarial', amount: 70.0 }),
      ]),
    );
  });

  it('5. Exclusión de anulados: la consulta a Prisma filtra con status: ACTIVE', async () => {
    prismaMock.expense.findMany.mockResolvedValue([]);
    prismaMock.companyExpense.findMany.mockResolvedValue([]);

    await service.aggregate(defaultInput);

    expect(prismaMock.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'ACTIVE',
        }),
      }),
    );
  });

  it('6. Rango de hasta 90 días: filtra por dateFrom y dateTo inclusivos', async () => {
    prismaMock.expense.findMany.mockResolvedValue([]);
    prismaMock.companyExpense.findMany.mockResolvedValue([]);

    const range90DaysInput = {
      ...defaultInput,
      dateFrom: new Date('2026-08-01T05:00:00.000Z'),
      dateTo: new Date('2026-10-30T04:59:59.999Z'),
    };

    await service.aggregate(range90DaysInput);

    expect(prismaMock.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          expenseDate: { gte: range90DaysInput.dateFrom, lte: range90DaysInput.dateTo },
        }),
      }),
    );
    expect(prismaMock.companyExpense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          expenseDate: { gte: range90DaysInput.dateFrom, lte: range90DaysInput.dateTo },
          type: 'GASTO_NOTARIAL',
        }),
      }),
    );
  });

  it('7. Moneda PEN y redondeo a 2 decimales', async () => {
    prismaMock.expense.findMany.mockResolvedValue([
      {
        id: 'exp-1',
        categoryId: 'cat-1',
        category: { name: 'Varios', group: 'OTROS' },
        amount: 33.333,
        currency: 'PEN',
        vehicleId: null,
        vehicle: null,
      },
      {
        id: 'exp-2',
        categoryId: 'cat-1',
        category: { name: 'Varios', group: 'OTROS' },
        amount: 66.666,
        currency: 'PEN',
        vehicleId: null,
        vehicle: null,
      },
    ]);
    prismaMock.companyExpense.findMany.mockResolvedValue([]);

    const result = await service.aggregate({
      ...defaultInput,
      rentalRevenue: 200.0,
    });

    expect(result.totalExpenses).toBe(100.0);
    expect(result.netIncomeReferential).toBe(100.0);
    expect(result.byCategory[0].amount).toBe(100.0);
  });
});
