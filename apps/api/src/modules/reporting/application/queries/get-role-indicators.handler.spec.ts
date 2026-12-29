import { ForbiddenException } from '@nestjs/common';
import { GetRoleIndicatorsHandler } from './get-role-indicators.handler';
import { GetRoleIndicatorsQuery } from './get-role-indicators.query';
import { resolveReportPeriod } from './reporting.utils';

function mocks() {
  const prisma = {
    reservation: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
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
    reservationResolution: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    incident: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    rental: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    rentalReturn: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    vehicleOperationalRecord: {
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

  it('SC-REP-ROL-04: Atención al Cliente: calcula consultas atendidas, convertidas y abiertas sin seguimiento', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.inquiry.findMany.mockResolvedValue([
      {
        id: 'inq-1',
        createdAt: new Date('2026-10-02T10:00:00Z'),
        status: 'REGISTRADA',
        reservations: [{ id: 'res-1' }],
        rentals: [],
        interactions: [{ id: 'int-1' }],
      },
      {
        id: 'inq-2',
        createdAt: new Date('2026-10-03T14:00:00Z'),
        status: 'COTIZADA',
        reservations: [],
        rentals: [],
        interactions: [], // abierta sin seguimiento
      },
      {
        id: 'inq-3',
        createdAt: new Date('2026-10-04T09:00:00Z'),
        status: 'REGISTRADA',
        reservations: [],
        rentals: [],
        interactions: [], // abierta sin seguimiento
      },
      {
        id: 'inq-4',
        createdAt: new Date('2026-10-05T09:00:00Z'),
        status: 'CONVERTIDA',
        reservations: [],
        rentals: [{ id: 'rent-1' }],
        interactions: [{ id: 'int-2' }],
      },
    ]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'CUSTOMER_SERVICE'),
    );

    expect(res.indicators.customerService).toBeDefined();
    const cs = res.indicators.customerService!;
    expect(cs.inquiriesAttended).toBe(4);
    expect(cs.convertedInquiries).toBe(2); // inq-1 y inq-4
    expect(cs.unfollowedOpenInquiries).toBe(2); // inq-2 y inq-3
    expect(cs.conversionRate).toBe(0.5);
  });

  it('SC-REP-ROL-CS-02: Consulta SOLO_PRECIO suma en atendidas y no entra en convertidas ni en sin seguimiento', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);

    prisma.inquiry.findMany.mockResolvedValue([
      {
        id: 'inq-quick-1',
        createdAt: new Date('2026-10-02T10:00:00Z'),
        status: 'SOLO_PRECIO',
        reservations: [],
        rentals: [],
        interactions: [], // Solo precio no cuenta como abierta sin seguimiento
        quickCompletedAt: null,
      },
      {
        id: 'inq-quick-2',
        createdAt: new Date('2026-10-03T11:00:00Z'),
        status: 'REGISTRADA',
        reservations: [],
        rentals: [],
        interactions: [], // Completada a REGISTRADA sin seguimiento -> sí suma
        quickCompletedAt: new Date('2026-10-03T15:00:00Z'),
      },
      {
        id: 'inq-normal-1',
        createdAt: new Date('2026-10-04T09:00:00Z'),
        status: 'CONVERTIDA',
        reservations: [{ id: 'res-1' }],
        rentals: [],
        interactions: [{ id: 'int-1' }],
        quickCompletedAt: null,
      },
    ]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'CUSTOMER_SERVICE'),
    );

    const cs = res.indicators.customerService!;
    expect(cs.inquiriesAttended).toBe(3); // Las 3 cuentan como atendidas
    expect(cs.convertedInquiries).toBe(1); // Solo inq-normal-1
    expect(cs.unfollowedOpenInquiries).toBe(1); // Solo inq-quick-2 (inq-quick-1 en SOLO_PRECIO está excluida)
    expect(cs.conversionRate).toBe(0.3333);
  });

  it('SC-REP-ROL-05: Administrativo: formalizados por persona (formalizedBy) y equipo, expedientes completos 100%, devoluciones 24h y pagos pendientes', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.rentalContract.count.mockResolvedValue(6);

    const deliveryPhotos = Array.from({ length: 35 }, (_, i) => ({ type: 'PHOTO', zone: `ZONE_${i}`, objectUrl: `url-photo-${i}` }));
    const deliveryVideos = Array.from({ length: 3 }, (_, i) => ({ type: 'VIDEO', zone: `VIDEO_${i}`, objectUrl: `url-video-${i}` }));
    const returnPhotos = Array.from({ length: 35 }, (_, i) => ({ type: 'PHOTO', zone: `RETURN_${i}`, objectUrl: `url-ret-photo-${i}` }));
    const returnVideos = Array.from({ length: 3 }, (_, i) => ({ type: 'VIDEO', zone: `RETURN_VIDEO_${i}`, objectUrl: `url-ret-video-${i}` }));

    // 1 alquiler cerrado con expediente 100% completo, 1 alquiler cerrado incompleto
    prisma.rental.findMany.mockResolvedValue([
      {
        id: 'rent-complete',
        status: 'CLOSED',
        alcoholTestResult: 'NEGATIVO',
        reservationId: 'res-1',
        notaryEvaluation: null,
        contract: { status: 'SIGNED', depositRequired: true },
        customer: { nationality: 'PERUANO', documentType: 'DNI', countryEntryDate: null },
        reservation: {
          paymentVoucherDocumentId: 'res-voucher-doc',
          documents: [{ id: 'res-voucher-doc', objectUrl: 'url-res-voucher' }],
        },
        deposit: {
          originalAmount: 1000,
          reservationCreditAmount: 0,
          paymentAmount: 1000,
          paymentVoucherDocumentId: 'doc-voucher',
          status: 'RETURNED',
        },
        documents: [
          { id: 'doc-id', documentType: 'ID_DOCUMENT', objectUrl: 'url-id' },
          { id: 'doc-lic', documentType: 'LICENSE', objectUrl: 'url-license' },
          { id: 'doc-addr', documentType: 'PROOF_OF_ADDRESS', objectUrl: 'url-addr' },
          { id: 'doc-voucher', documentType: 'VOUCHER', objectUrl: 'url-voucher' },
          { id: 'doc-ret-act', documentType: 'DEPOSIT_RETURN_ACT', objectUrl: 'url-ret-act' },
          { id: 'doc-ret-voucher', documentType: 'DEPOSIT_RETURN_VOUCHER', objectUrl: 'url-ret-voucher' },
        ],
        evidence: [...deliveryPhotos, ...deliveryVideos],
        rentalReturn: {
          status: 'CERRADA',
          inspectedAt: new Date('2026-10-03T11:00:00Z'),
          closedAt: new Date('2026-10-03T12:00:00Z'),
          finalSettlementAmount: 0,
          evidences: [...returnPhotos, ...returnVideos],
        },
        incidents: [],
      },
      {
        id: 'rent-incomplete',
        status: 'CLOSED',
        alcoholTestResult: null, // falta
        reservationId: null,
        notaryEvaluation: null,
        contract: { status: 'SIGNED', depositRequired: true },
        customer: { nationality: 'PERUANO', documentType: 'DNI', countryEntryDate: null },
        reservation: null,
        deposit: null,
        documents: [],
        evidence: [],
        rentalReturn: null,
        incidents: [{ status: 'ABIERTA' }],
      },
    ]);

    // Devoluciones en 24h: 1 dentro de 24h, 1 fuera de 24h, 1 sin fecha de referencia
    prisma.rentalReturn.findMany.mockResolvedValue([
      {
        receivedAt: new Date('2026-10-03T10:00:00Z'),
        closedAt: new Date('2026-10-03T20:00:00Z'), // 10h <= 24h
      },
      {
        receivedAt: new Date('2026-10-01T10:00:00Z'),
        closedAt: new Date('2026-10-03T12:00:00Z'), // 50h > 24h
      },
      {
        receivedAt: null, // sin fecha de referencia -> excluida
        closedAt: new Date('2026-10-04T12:00:00Z'),
      },
    ]);

    // Pagos pendientes
    const past2Days = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    const past5Days = new Date(Date.now() - 5 * 24 * 3600 * 1000);
    prisma.reservation.findMany.mockResolvedValue([{ createdAt: past2Days }]);
    prisma.rentalDeposit.findMany.mockResolvedValue([{ createdAt: past5Days, rental: { rentalReturn: { receivedAt: past5Days } } }]);
    prisma.reservationResolution.findMany.mockResolvedValue([]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE'),
    );

    const adm = res.indicators.administrative!;
    expect(adm.formalizedRentals).toBe(6);
    expect(adm.totalClosedRentals).toBe(2);
    expect(adm.closedFilesCompleteness100).toBe(1);
    expect(adm.closedFilesCompletenessRate).toBe(0.5);

    // Devoluciones 24h
    expect(adm.returnsEvaluated).toBe(2);
    expect(adm.returnsClosedWithin24h).toBe(1);
    expect(adm.returnsWithoutReferenceDate).toBe(1);
    expect(adm.returnsClosedWithin24hRate).toBe(0.5);

    // Pagos pendientes
    expect(adm.pendingPayments.unvalidatedReservations.count).toBe(1);
    expect(adm.pendingPayments.unsettledDeposits.count).toBe(1);
    expect(adm.pendingPayments.pendingSaleRefunds.count).toBe(0);
  });

  it('alquiler cerrado con documentos requeridos faltantes (ej. falta recibo de agua/luz) NO cuenta como completo en closedFilesCompleteness100', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.rentalContract.count.mockResolvedValue(1);

    const deliveryPhotos = Array.from({ length: 35 }, (_, i) => ({ type: 'PHOTO', zone: `ZONE_${i}`, objectUrl: `url-photo-${i}` }));
    const deliveryVideos = Array.from({ length: 3 }, (_, i) => ({ type: 'VIDEO', zone: `VIDEO_${i}`, objectUrl: `url-video-${i}` }));
    const returnPhotos = Array.from({ length: 35 }, (_, i) => ({ type: 'PHOTO', zone: `RETURN_${i}`, objectUrl: `url-ret-photo-${i}` }));
    const returnVideos = Array.from({ length: 3 }, (_, i) => ({ type: 'VIDEO', zone: `RETURN_VIDEO_${i}`, objectUrl: `url-ret-video-${i}` }));

    // Alquiler con entrega, retorno, contrato, alcoholemia, pero le falta PROOF_OF_ADDRESS
    prisma.rental.findMany.mockResolvedValue([
      {
        id: 'rent-missing-docs',
        status: 'CLOSED',
        alcoholTestResult: 'NEGATIVO',
        reservationId: null,
        notaryEvaluation: null,
        contract: { status: 'SIGNED', depositRequired: true },
        customer: { nationality: 'PERUANO', documentType: 'DNI', countryEntryDate: null },
        reservation: null,
        deposit: {
          originalAmount: 1000,
          reservationCreditAmount: 0,
          paymentAmount: 1000,
          paymentVoucherDocumentId: 'doc-voucher',
          status: 'RETURNED',
        },
        documents: [
          { id: 'doc-id', documentType: 'ID_DOCUMENT', objectUrl: 'url-id' },
          { id: 'doc-lic', documentType: 'LICENSE', objectUrl: 'url-license' },
          // Falta PROOF_OF_ADDRESS
          { id: 'doc-voucher', documentType: 'VOUCHER', objectUrl: 'url-voucher' },
        ],
        evidence: [...deliveryPhotos, ...deliveryVideos],
        rentalReturn: {
          status: 'CERRADA',
          inspectedAt: new Date('2026-10-03T11:00:00Z'),
          closedAt: new Date('2026-10-03T12:00:00Z'),
          finalSettlementAmount: 0,
          evidences: [...returnPhotos, ...returnVideos],
        },
        incidents: [],
      },
    ]);

    prisma.rentalReturn.findMany.mockResolvedValue([]);
    prisma.reservation.findMany.mockResolvedValue([]);
    prisma.rentalDeposit.findMany.mockResolvedValue([]);
    prisma.reservationResolution.findMany.mockResolvedValue([]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE'),
    );

    const adm = res.indicators.administrative!;
    expect(adm.totalClosedRentals).toBe(1);
    expect(adm.closedFilesCompleteness100).toBe(0);
    expect(adm.closedFilesCompletenessRate).toBe(0);
  });

  it('SC-REP-ROL-06: Operativo: incidencias abiertas (ABIERTA y VIA_LEGAL) y tiempo promedio de cierre', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.incident.count.mockResolvedValue(5);
    prisma.incident.findMany.mockResolvedValue([
      {
        reportedAt: new Date('2026-10-02T10:00:00Z'),
        resolvedAt: new Date('2026-10-03T10:00:00Z'), // 24 horas
      },
      {
        reportedAt: new Date('2026-10-04T08:00:00Z'),
        resolvedAt: new Date('2026-10-04T20:00:00Z'), // 12 horas
      },
    ]);
    prisma.vehicleOperationalRecord.findMany.mockResolvedValue([
      {
        performedAt: new Date('2026-10-02T10:00:00Z'),
        subsanatedAt: new Date('2026-10-03T10:00:00Z'), // 24 horas
      },
      {
        performedAt: new Date('2026-10-04T08:00:00Z'),
        subsanatedAt: new Date('2026-10-04T14:00:00Z'), // 6 horas
      },
    ]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'OPERATIONAL'),
    );

    const op = res.indicators.operational!;
    expect(op.openIncidents).toBe(5);
    // Promedio: (24 + 12) / 2 = 18.0 horas
    expect(op.averageIncidentResolutionHours).toBe(18.0);
    // Promedio: (24 + 6) / 2 = 15.0 horas
    expect(op.averageObservationClosureHours).toBe(15.0);

    expect(prisma.incident.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['ABIERTA', 'VIA_LEGAL'] },
        }),
      }),
    );
  });

  it('Fase 2 Ítem D: ámbito individual (READ_OWN_INDICATORS) filtra devoluciones por closedBy = actor; NULL queda excluido', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockImplementation(async (_org, _role, _res, act) => {
      if (act === 'READ_OWN_INDICATORS') return true;
      if (act === 'READ_TEAM_INDICATORS') return false;
      return false;
    });

    prisma.rentalContract.count.mockResolvedValue(0);
    prisma.rental.findMany.mockResolvedValue([]);
    prisma.rentalReturn.findMany.mockResolvedValue([
      {
        receivedAt: new Date('2026-10-03T10:00:00Z'),
        closedAt: new Date('2026-10-03T20:00:00Z'),
      },
    ]);
    prisma.reservation.findMany.mockResolvedValue([]);
    prisma.rentalDeposit.findMany.mockResolvedValue([]);
    prisma.reservationResolution.findMany.mockResolvedValue([]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('user-agent-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE'),
    );

    expect(res.scope).toBe('OWN');
    expect(prisma.rentalReturn.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          closedBy: 'user-agent-1',
          closedAt: { gte: dateFrom, lte: dateTo },
        }),
      }),
    );
    expect(res.indicators.administrative?.returnsClosedWithin24h).toBe(1);
  });

  it('Fase 2 Ítem D: ámbito equipo (READ_TEAM_INDICATORS) NO filtra por closedBy, incluye registros históricos con closed_by NULL', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockImplementation(async (_org, _role, _res, act) => {
      if (act === 'READ_TEAM_INDICATORS') return true;
      return false;
    });

    prisma.rentalContract.count.mockResolvedValue(0);
    prisma.rental.findMany.mockResolvedValue([]);
    prisma.rentalReturn.findMany.mockResolvedValue([
      {
        receivedAt: new Date('2026-10-03T10:00:00Z'),
        closedAt: new Date('2026-10-03T20:00:00Z'),
      },
      {
        receivedAt: new Date('2026-10-02T10:00:00Z'),
        closedAt: new Date('2026-10-02T15:00:00Z'),
      },
    ]);
    prisma.reservation.findMany.mockResolvedValue([]);
    prisma.rentalDeposit.findMany.mockResolvedValue([]);
    prisma.reservationResolution.findMany.mockResolvedValue([]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('user-manager', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE'),
    );

    expect(res.scope).toBe('TEAM');
    const returnCallWhere = prisma.rentalReturn.findMany.mock.calls[0][0].where;
    expect(returnCallWhere.closedBy).toBeUndefined();
    expect(returnCallWhere.closedAt).toBeDefined();
    expect(res.indicators.administrative?.returnsClosedWithin24h).toBe(2);
  });

  it('Fase 2 Ítem D: con READ_TEAM_INDICATORS y targetUserId explícito, filtra por closedBy del targetUserId', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockImplementation(async (_org, _role, _res, act) => {
      if (act === 'READ_TEAM_INDICATORS') return true;
      return false;
    });

    prisma.rentalContract.count.mockResolvedValue(0);
    prisma.rental.findMany.mockResolvedValue([]);
    prisma.rentalReturn.findMany.mockResolvedValue([]);
    prisma.reservation.findMany.mockResolvedValue([]);
    prisma.rentalDeposit.findMany.mockResolvedValue([]);
    prisma.reservationResolution.findMany.mockResolvedValue([]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('user-manager', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE', 'target-agent-9'),
    );

    expect(res.scope).toBe('OWN');
    expect(prisma.rentalReturn.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          closedBy: 'target-agent-9',
        }),
      }),
    );
  });

  it('excluye adjuntos de paso 2 y 3 (MTC, BIOMETRIC_SHEET, RENIEC_RECORD) de los conteos de entrega en closedFilesCompleteness100', async () => {
    const { prisma, workContext, matrixAuth } = mocks();
    matrixAuth.isAllowed.mockResolvedValue(true);
    prisma.rentalContract.count.mockResolvedValue(1);

    // 34 fotos de entrega + 3 adjuntos de pasos 2/3 -> NO debe alcanzar las 35 fotos requeridas
    const deliveryPhotos = Array.from({ length: 34 }, (_, i) => ({ type: 'PHOTO', zone: 'FRONTAL', objectUrl: `url-photo-${i}` }));
    const nonChecklist = [
      { type: 'PHOTO', zone: 'MTC', objectUrl: 'url-mtc' },
      { type: 'PHOTO', zone: 'BIOMETRIC_SHEET', objectUrl: 'url-bio' },
      { type: 'PHOTO', zone: 'RENIEC_RECORD', objectUrl: 'url-reniec' },
    ];
    const deliveryVideos = Array.from({ length: 3 }, (_, i) => ({ type: 'VIDEO', zone: 'INTERIOR', objectUrl: `url-video-${i}` }));
    const returnPhotos = Array.from({ length: 35 }, (_, i) => ({ type: 'PHOTO', zone: 'FRONTAL', objectUrl: `url-ret-photo-${i}` }));
    const returnVideos = Array.from({ length: 3 }, (_, i) => ({ type: 'VIDEO', zone: 'INTERIOR', objectUrl: `url-ret-video-${i}` }));

    prisma.rental.findMany.mockResolvedValue([
      {
        id: 'rent-34-plus-mtc',
        status: 'CLOSED',
        alcoholTestResult: 'FAVORABLE',
        reservationId: null,
        notaryEvaluation: null,
        contract: { status: 'SIGNED', depositRequired: true },
        customer: { nationality: 'PERUANO', documentType: 'DNI', countryEntryDate: null },
        reservation: null,
        deposit: {
          originalAmount: 1000,
          reservationCreditAmount: 0,
          paymentAmount: 1000,
          paymentVoucherDocumentId: 'doc-voucher',
          status: 'RETURNED',
        },
        documents: [
          { id: 'doc-id', documentType: 'ID_DOCUMENT', objectUrl: 'url-id' },
          { id: 'doc-lic', documentType: 'LICENSE', objectUrl: 'url-license' },
          { id: 'doc-addr', documentType: 'PROOF_OF_ADDRESS', objectUrl: 'url-addr' },
          { id: 'doc-voucher', documentType: 'PAYMENT_VOUCHER', objectUrl: 'url-voucher' },
        ],
        evidence: [...deliveryPhotos, ...nonChecklist, ...deliveryVideos],
        rentalReturn: {
          status: 'CERRADA',
          inspectedAt: new Date('2026-10-03T11:00:00Z'),
          closedAt: new Date('2026-10-03T12:00:00Z'),
          finalSettlementAmount: 0,
          evidences: [...returnPhotos, ...returnVideos],
        },
        incidents: [],
      },
    ]);

    prisma.rentalReturn.findMany.mockResolvedValue([]);
    prisma.reservation.findMany.mockResolvedValue([]);
    prisma.rentalDeposit.findMany.mockResolvedValue([]);
    prisma.reservationResolution.findMany.mockResolvedValue([]);

    const handler = new GetRoleIndicatorsHandler(workContext as any, matrixAuth as any, prisma as any);
    const { dateFrom, dateTo } = resolveReportPeriod({ dateFrom: '2026-10-01', dateTo: '2026-10-10' });
    const res = await handler.execute(
      new GetRoleIndicatorsQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo, 'ADMINISTRATIVE'),
    );

    expect(res.indicators.administrative!.totalClosedRentals).toBe(1);
    expect(res.indicators.administrative!.closedFilesCompleteness100).toBe(0);
  });
});
