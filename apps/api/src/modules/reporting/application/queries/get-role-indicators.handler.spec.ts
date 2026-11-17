import { ForbiddenException } from '@nestjs/common';
import { GetRoleIndicatorsHandler } from './get-role-indicators.handler';
import { GetRoleIndicatorsQuery } from './get-role-indicators.query';
import { resolveReportPeriod } from './reporting.utils';

function mocks() {
  const prisma = {
    reservation: {
      count: jest.fn().mockResolvedValue(0),
    },
    inquiry: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    rentalContract: {
      count: jest.fn().mockResolvedValue(0),
    },
    rentalDeposit: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    incident: {
      count: jest.fn().mockResolvedValue(0),
    },
    rental: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    rentalReturn: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const workContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: 'org-1',
      companyId: 'comp-1',
      branchId: 'branch-1',
      roleId: 'role-front',
    }),
  };
  const matrixAuth = {
    isAllowed: jest.fn().mockResolvedValue(true),
  };
  return { prisma, workContext, matrixAuth };
}

describe('GetRoleIndicatorsHandler (Fase 2 Ítem D)', () => {
  it('SC-REP-ROL-01: lanza ForbiddenException si el actor no tiene ninguno de los dos permisos', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(false);
    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });

    await expect(
      handler.execute(new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo)),
    ).rejects.toThrow(ForbiddenException);

    expect(matrixAuth.isAllowed).toHaveBeenCalledWith('org-1', 'role-front', 'REPORT', 'READ_TEAM_INDICATORS', {
      companyId: 'comp-1',
      branchId: 'branch-1',
    });
    expect(matrixAuth.isAllowed).toHaveBeenCalledWith('org-1', 'role-front', 'REPORT', 'READ_OWN_INDICATORS', {
      companyId: 'comp-1',
      branchId: 'branch-1',
    });
  });

  it('SC-REP-ROL-02: con READ_OWN_INDICATORS resuelve scope OWN y fuerza targetUserId al actor; bloquea consultar a otro usuario', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    // canTeam = false, canOwn = true
    matrixAuth.isAllowed.mockImplementation((_org, _r, _mod, action) => {
      if (action === 'READ_TEAM_INDICATORS') return Promise.resolve(false);
      if (action === 'READ_OWN_INDICATORS') return Promise.resolve(true);
      return Promise.resolve(false);
    });
    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });

    // Consulta propia exitosa
    const ownResult = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo),
    );
    expect(ownResult.scope).toBe('OWN');
    expect(ownResult.targetUserId).toBe('uid-1');

    // Intento de consultar a otro usuario bloqueado
    await expect(
      handler.execute(
        new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'ALL', 'uid-other'),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('SC-REP-ROL-03: con READ_TEAM_INDICATORS permite scope TEAM o consultar a targetUserId', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockImplementation((_org, _r, _mod, action) => {
      if (action === 'READ_TEAM_INDICATORS') return Promise.resolve(true);
      return Promise.resolve(false);
    });
    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });

    // Consulta de equipo sin targetUserId
    const teamResult = await handler.execute(
      new GetRoleIndicatorsQuery('uid-admin', 'comp-1', 'branch-1', dateFrom, dateTo),
    );
    expect(teamResult.scope).toBe('TEAM');
    expect(teamResult.targetUserId).toBeNull();

    // Consulta de targetUserId específico
    const targetedResult = await handler.execute(
      new GetRoleIndicatorsQuery('uid-admin', 'comp-1', 'branch-1', dateFrom, dateTo, 'ALL', 'uid-agent'),
    );
    expect(targetedResult.scope).toBe('OWN');
    expect(targetedResult.targetUserId).toBe('uid-agent');
  });

  it('SC-REP-ROL-04: calcula métricas de Atención al Cliente (reservas, cotizaciones convertidas y tiempo de respuesta)', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.reservation.count.mockResolvedValue(10);
    prisma.inquiry.findMany.mockResolvedValue([
      {
        id: 'inq-1',
        createdAt: new Date('2026-10-02T10:00:00Z'),
        status: 'REGISTRADA',
        reservations: [{ id: 'res-1' }],
        rentals: [],
        quotations: [{ createdAt: new Date('2026-10-02T10:30:00Z') }], // 30 min
        interactions: [],
      },
      {
        id: 'inq-2',
        createdAt: new Date('2026-10-03T14:00:00Z'),
        status: 'REGISTRADA',
        reservations: [],
        rentals: [],
        quotations: [],
        interactions: [{ occurredAt: new Date('2026-10-03T14:10:00Z') }], // 10 min
      },
      {
        id: 'inq-3',
        createdAt: new Date('2026-10-04T09:00:00Z'),
        status: 'REGISTRADA',
        reservations: [],
        rentals: [],
        quotations: [],
        interactions: [],
      },
    ]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'CUSTOMER_SERVICE'),
    );

    expect(res.indicators.customerService).toBeDefined();
    expect(res.indicators.administrative).toBeUndefined();
    expect(res.indicators.operational).toBeUndefined();

    const cs = res.indicators.customerService!;
    expect(cs.reservationsCreated).toBe(10);
    expect(cs.totalInquiries).toBe(3);
    expect(cs.convertedInquiries).toBe(1);
    expect(cs.conversionRate).toBe(0.3333);
    // Promedio de respuestas: (30 + 10) / 2 = 20.0
    expect(cs.averageResponseTimeMinutes).toBe(20.0);
  });

  it('SC-REP-ROL-05: calcula métricas Administrativas (contratos formalizados, reembolsos en plazo e incidencias tramitadas)', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.rentalContract.count.mockResolvedValue(8);
    prisma.incident.count.mockResolvedValue(4);
    prisma.rentalDeposit.findMany.mockResolvedValue([
      // 1 Reembolso dentro de plazo: retorno recibido el 2026-10-03 10:00, aprobado el 2026-10-04 08:00 (22h <= 24h)
      {
        id: 'dep-1',
        status: 'RETURNED',
        closedAt: new Date('2026-10-04T08:00:00Z'),
        rental: {
          rentalReturn: {
            receivedAt: new Date('2026-10-03T10:00:00Z'),
          },
        },
      },
      // 1 Reembolso fuera de plazo: retorno recibido el 2026-10-01 10:00, aprobado el 2026-10-03 12:00 (50h > 24h)
      {
        id: 'dep-2',
        status: 'RETURNED',
        closedAt: new Date('2026-10-03T12:00:00Z'),
        rental: {
          rentalReturn: {
            receivedAt: new Date('2026-10-01T10:00:00Z'),
          },
        },
      },
    ]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE'),
    );

    const adm = res.indicators.administrative!;
    expect(adm.contractsFormalized).toBe(8);
    expect(adm.totalRefundsProcessed).toBe(2);
    expect(adm.refundsApprovedOnTime).toBe(1);
    expect(adm.onTimeRefundRate).toBe(0.5);
    expect(adm.incidentsProcessed).toBe(4);
  });

  it('SC-REP-ROL-06: calcula métricas Operativas (entregas a tiempo, devoluciones con checklist e incidencias reportadas)', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.incident.count.mockResolvedValue(3);
    // 2 Entregas: una directa (a tiempo) y una con reserva retrasada
    prisma.rental.findMany.mockResolvedValue([
      {
        id: 'r-1',
        startAt: new Date('2026-10-02T10:00:00Z'),
        reservation: null, // directa -> a tiempo
      },
      {
        id: 'r-2',
        startAt: new Date('2026-10-03T12:00:00Z'),
        reservation: { startAt: new Date('2026-10-03T10:00:00Z') }, // 2h tarde > 30 min -> tarde
      },
    ]);
    // 2 Devoluciones: una inspeccionada y una sin inspeccionar
    prisma.rentalReturn.findMany.mockResolvedValue([
      { inspectedAt: new Date('2026-10-02T11:00:00Z') },
      { inspectedAt: null },
    ]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'OPERATIONAL'),
    );

    const op = res.indicators.operational!;
    expect(op.totalDeliveries).toBe(2);
    expect(op.onTimeDeliveries).toBe(1);
    expect(op.onTimeDeliveryRate).toBe(0.5);
    expect(op.totalReturns).toBe(2);
    expect(op.returnsWithCompleteChecklist).toBe(1);
    expect(op.completeChecklistRate).toBe(0.5);
    expect(op.incidentsReported).toBe(3);
  });
});
