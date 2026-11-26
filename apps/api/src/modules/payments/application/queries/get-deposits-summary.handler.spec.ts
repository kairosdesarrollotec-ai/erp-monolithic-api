import { GetDepositsSummaryHandler } from './get-deposits-summary.handler';
import { GetDepositsSummaryQuery } from './get-deposits-summary.query';

/**
 * PAG-01 — Pruebas del handler de resumen de garantias.
 * BR-PAG-007: requiere PAYMENT.READ_LIST (validado por PaymentAccessService).
 * INV-PAG-005: aislamiento multiempresa — groupBy filtra por rental.operatingCompanyId.
 */

function buildMockAccess(companyId = 'comp-1', branchId = 'branch-1') {
  return {
    authorize: jest.fn().mockResolvedValue({
      context: {
        organizationId: 'org-1',
        companyId,
        branchId,
        roleId: 'role-CASHIER',
      },
      scope: {
        organizationId: 'org-1',
        companyId,
        branchId,
      },
    }),
  };
}

function buildMockPrisma(
  groupByResult: unknown[] = [],
  adjustmentGroups: { type: string; _sum: { amount: number }; status?: string }[] = [],
  returnedWithoutRelease: number | null = null,
  retainedWithoutAdjustments: number | null = null,
) {
  return {
    rentalDeposit: {
      groupBy: jest.fn().mockResolvedValue(groupByResult),
      aggregate: jest.fn().mockImplementation((args: any) => {
        if (args?.where?.status === 'RETURNED') {
          return Promise.resolve({ _sum: { originalAmount: returnedWithoutRelease } });
        }
        if (args?.where?.status === 'RETAINED') {
          return Promise.resolve({ _sum: { originalAmount: retainedWithoutAdjustments } });
        }
        return Promise.resolve({ _sum: { originalAmount: null } });
      }),
    },
    rentalDepositAdjustment: {
      groupBy: jest.fn().mockResolvedValue(adjustmentGroups),
      aggregate: jest.fn().mockImplementation((args: any) => {
        const depositStatus = args?.where?.deposit?.status;
        const types: string[] = Array.isArray(args?.where?.type?.in)
          ? args.where.type.in
          : args?.where?.type
            ? [args.where.type]
            : [];
        const matching = adjustmentGroups.filter(
          (g) =>
            (!depositStatus || !g.status || g.status === depositStatus) &&
            (types.length === 0 || types.includes(g.type)),
        );
        const total = matching.reduce((sum, g) => sum + (g._sum.amount ? Number(g._sum.amount) : 0), 0);
        return Promise.resolve({ _sum: { amount: total } });
      }),
    },
  };
}

describe('GetDepositsSummaryHandler (PAG-01 / BR-PAG-007)', () => {
  it('Escenario develop: cada tarjeta refleja solo sus garantías y no mezcla montos de otros estados', async () => {
    // Escenario real de develop (24-nov-2026):
    // - 1 RETURNED de 400 con release de 400
    // - 3 PARTIALLY_RETAINED de 400, 1000, 1000 con retenciones 200, 200, 2100 y releases 200, 800, 0
    // - 3 RETAINED de 400, 1000, 1000 (sin ajustes o retención directa de 2400)
    // - 1 HELD de 400
    const prisma = {
      rentalDeposit: {
        groupBy: jest.fn().mockResolvedValue([
          { status: 'RETURNED', _count: { id: 1 }, _sum: { originalAmount: 400 } },
          { status: 'PARTIALLY_RETAINED', _count: { id: 3 }, _sum: { originalAmount: 2400 } },
          { status: 'RETAINED', _count: { id: 3 }, _sum: { originalAmount: 2400 } },
          { status: 'HELD', _count: { id: 1 }, _sum: { originalAmount: 400 } },
        ]),
        aggregate: jest.fn().mockImplementation((args: any) => {
          if (args?.where?.status === 'RETURNED') {
            return Promise.resolve({ _sum: { originalAmount: 0 } });
          }
          if (args?.where?.status === 'RETAINED') {
            return Promise.resolve({ _sum: { originalAmount: 2400 } });
          }
          return Promise.resolve({ _sum: { originalAmount: 0 } });
        }),
      },
      rentalDepositAdjustment: {
        groupBy: jest.fn().mockResolvedValue([
          { type: 'RELEASE', _sum: { amount: 2400 } },
          { type: 'DISCOUNT', _sum: { amount: 400 } },
          { type: 'FULL_RETENTION', _sum: { amount: 2400 } },
          { type: 'IMMOBILIZATION_CHARGE', _sum: { amount: 2100 } },
        ]),
        aggregate: jest.fn().mockImplementation((args: any) => {
          const status = args?.where?.deposit?.status;
          if (status === 'RETURNED') {
            return Promise.resolve({ _sum: { amount: 400 } });
          }
          if (status === 'PARTIALLY_RETAINED') {
            return Promise.resolve({ _sum: { amount: 2500 } });
          }
          if (status === 'RETAINED') {
            return Promise.resolve({ _sum: { amount: 0 } });
          }
          return Promise.resolve({ _sum: { amount: 0 } });
        }),
      },
    };

    const handler = new GetDepositsSummaryHandler(buildMockAccess() as any, prisma as any);
    const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

    expect(result.held).toBe(1);
    expect(result.returned).toBe(1);
    expect(result.partiallyRetained).toBe(3);
    expect(result.retained).toBe(3);
    expect(result.heldAmount).toBe(400);
    expect(result.returnedAmount).toBe(400); // NO 2400
    expect(result.retainedAmount).toBe(2500); // NO 4900
    expect((result as any).fullyRetainedAmount).toBe(2400);
  });

  describe('Montos devueltos y retenidos por separado', () => {
    it('garantia parcial: S/ 140 retenidos en parcialmente retenidas y 0 en devueltas (RELEASE de parcial no va a devueltas)', async () => {
      const prisma = buildMockPrisma(
        [{ status: 'PARTIALLY_RETAINED', _count: { id: 1 }, _sum: { originalAmount: 1000 } }],
        [
          { type: 'RELEASE', _sum: { amount: 860 }, status: 'PARTIALLY_RETAINED' },
          { type: 'DISCOUNT', _sum: { amount: 140 }, status: 'PARTIALLY_RETAINED' },
        ],
      );
      const handler = new GetDepositsSummaryHandler(buildMockAccess() as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.returnedAmount).toBe(0);
      expect(result.retainedAmount).toBe(140);
      expect(result.heldAmount).toBe(0);
      expect(result.fullyRetainedAmount).toBe(0);
    });

    it('garantia devuelta con ajuste RELEASE suma en returnedAmount', async () => {
      const prisma = buildMockPrisma(
        [{ status: 'RETURNED', _count: { id: 1 }, _sum: { originalAmount: 860 } }],
        [{ type: 'RELEASE', _sum: { amount: 860 }, status: 'RETURNED' }],
      );
      const handler = new GetDepositsSummaryHandler(buildMockAccess() as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.returnedAmount).toBe(860);
      expect(result.retainedAmount).toBe(0);
      expect(result.heldAmount).toBe(0);
    });

    it('garantia devuelta por aprobacion manual (sin ajuste RELEASE) cuenta su monto original como devuelto', async () => {
      const prisma = buildMockPrisma(
        [{ status: 'RETURNED', _count: { id: 1 }, _sum: { originalAmount: 500 } }],
        [],
        500,
      );
      const handler = new GetDepositsSummaryHandler(buildMockAccess() as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.returnedAmount).toBe(500);
      expect(result.retainedAmount).toBe(0);
    });

    it('suma descuentos, retencion total y cargo de inmovilizacion como retenido de PARTIALLY_RETAINED', async () => {
      const prisma = buildMockPrisma([], [
        { type: 'DISCOUNT', _sum: { amount: 40 }, status: 'PARTIALLY_RETAINED' },
        { type: 'FULL_RETENTION', _sum: { amount: 300 }, status: 'PARTIALLY_RETAINED' },
        { type: 'IMMOBILIZATION_CHARGE', _sum: { amount: 60 }, status: 'PARTIALLY_RETAINED' },
      ]);
      const handler = new GetDepositsSummaryHandler(buildMockAccess() as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.retainedAmount).toBe(400);
    });

    it('garantias retenidas definitivas computan en fullyRetainedAmount y no se mezclan en retainedAmount', async () => {
      const prisma = buildMockPrisma(
        [{ status: 'RETAINED', _count: { id: 1 }, _sum: { originalAmount: 1200 } }],
        [{ type: 'FULL_RETENTION', _sum: { amount: 1200 }, status: 'RETAINED' }],
      );
      const handler = new GetDepositsSummaryHandler(buildMockAccess() as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.fullyRetainedAmount).toBe(1200);
      expect(result.retainedAmount).toBe(0);
    });
  });

  describe('Calculo de conteos y montos', () => {
    it('devuelve conteos y montos correctos a partir del resultado de groupBy', async () => {
      const access = buildMockAccess();
      const prisma = buildMockPrisma([
        { status: 'HELD', _count: { id: 14 }, _sum: { originalAmount: 18200 } },
        { status: 'RETURNED', _count: { id: 42 }, _sum: { originalAmount: 35600 } },
      ]);

      const handler = new GetDepositsSummaryHandler(access as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.held).toBe(14);
      expect(result.returned).toBe(42);
      expect(result.retained).toBe(0);
      expect(result.partiallyRetained).toBe(0);
      expect(result.totalAmount).toBe(53800);
      expect(result.heldAmount).toBe(18200);
    });

    it('incluye conteos para RETAINED y PARTIALLY_RETAINED cuando existen en el groupBy', async () => {
      const access = buildMockAccess();
      const prisma = buildMockPrisma([
        { status: 'HELD', _count: { id: 5 }, _sum: { originalAmount: 5000 } },
        { status: 'RETAINED', _count: { id: 3 }, _sum: { originalAmount: 3000 } },
        { status: 'PARTIALLY_RETAINED', _count: { id: 2 }, _sum: { originalAmount: 1500 } },
      ]);

      const handler = new GetDepositsSummaryHandler(access as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.retained).toBe(3);
      expect(result.partiallyRetained).toBe(2);
      expect(result.totalAmount).toBe(9500);
    });
  });

  describe('P0 — Aislamiento multiempresa (INV-PAG-005)', () => {
    it('el groupBy incluye rental.operatingCompanyId y rental.branchId del scope autorizado', async () => {
      const companyId = 'comp-motrix';
      const branchId = 'branch-arequipa';
      const access = buildMockAccess(companyId, branchId);
      const prisma = buildMockPrisma([]);

      const handler = new GetDepositsSummaryHandler(access as any, prisma as any);
      await handler.execute(new GetDepositsSummaryQuery('uid-1', companyId, branchId));

      expect(prisma.rentalDeposit.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            rental: expect.objectContaining({
              operatingCompanyId: companyId,
              branchId: branchId,
            }),
          }),
        }),
      );
    });

    it('no expone datos de otra empresa: el scope siempre proviene del contexto autorizado, no del query', async () => {
      // El access.authorize devuelve comp-1/branch-1 independientemente de lo que
      // el cliente pase en el query. Esto garantiza que el scope es el del token,
      // no el del payload.
      const access = buildMockAccess('comp-1', 'branch-1');
      const prisma = buildMockPrisma([]);

      const handler = new GetDepositsSummaryHandler(access as any, prisma as any);
      // El query puede venir con comp-other, pero el scope del groupBy usa comp-1
      await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-other', 'branch-other'));

      // authorize fue llamado con los datos del query (como input de autorizacion)
      expect(access.authorize).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: 'comp-other' }),
        'READ_LIST',
      );

      // pero el groupBy usa el scope resultante del authorize (comp-1/branch-1)
      expect(prisma.rentalDeposit.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            rental: expect.objectContaining({
              operatingCompanyId: 'comp-1',
            }),
          }),
        }),
      );
    });
  });

  describe('Scope vacio — todos los valores en cero', () => {
    it('retorna todos los conteos en cero cuando groupBy devuelve arreglo vacio', async () => {
      const access = buildMockAccess();
      const prisma = buildMockPrisma([]); // sin garantias en el scope

      const handler = new GetDepositsSummaryHandler(access as any, prisma as any);
      const result = await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(result.held).toBe(0);
      expect(result.returned).toBe(0);
      expect(result.retained).toBe(0);
      expect(result.partiallyRetained).toBe(0);
      expect(result.totalAmount).toBe(0);
      expect(result.heldAmount).toBe(0);
    });
  });

  describe('Campos del groupBy', () => {
    it('el groupBy agrupa por status e incluye _count id y _sum originalAmount', async () => {
      const access = buildMockAccess();
      const prisma = buildMockPrisma([]);

      const handler = new GetDepositsSummaryHandler(access as any, prisma as any);
      await handler.execute(new GetDepositsSummaryQuery('uid-1', 'comp-1', 'branch-1'));

      expect(prisma.rentalDeposit.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          by: ['status'],
          _count: { id: true },
          _sum: { originalAmount: true },
        }),
      );
    });
  });
});
