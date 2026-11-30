import { ForbiddenException } from '@nestjs/common';
import { GetUserActivityHandler } from './get-user-activity.handler';

describe('GetUserActivityHandler', () => {
  let handler: GetUserActivityHandler;
  let prismaMock: any;
  let matrixAuthMock: any;
  let nameResolverMock: any;

  beforeEach(() => {
    prismaMock = {
      userSession: {
        findMany: jest.fn(),
      },
      inquiry: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      reservation: {
        findFirst: jest.fn(),
      },
      rental: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      rentalReturn: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
    };
    matrixAuthMock = {
      assertAllowed: jest.fn(),
    };
    nameResolverMock = {
      resolveNames: jest.fn(),
    };

    handler = new GetUserActivityHandler(prismaMock, matrixAuthMock, nameResolverMock);
  });

  it('rechaza con 403 ForbiddenException si el rol no tiene AUDIT.VIEW_ACTORS', async () => {
    matrixAuthMock.assertAllowed.mockRejectedValueOnce(
      new ForbiddenException('Permiso denegado: se requiere AUDIT.VIEW_ACTORS'),
    );

    await expect(
      handler.execute({
        organizationId: 'org-1',
        companyId: 'comp-1',
        roleId: 'OPERADOR',
        firebaseUid: 'user-op',
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(matrixAuthMock.assertAllowed).toHaveBeenCalledWith(
      'org-1',
      'OPERADOR',
      'AUDIT',
      'VIEW_ACTORS',
      { companyId: 'comp-1', branchId: '' },
    );
  });

  it('devuelve sesiones, últimos registros y promedios de proceso calculados por usuario', async () => {
    matrixAuthMock.assertAllowed.mockResolvedValueOnce(undefined);

    const sessionStart = new Date('2026-11-30T08:00:00.000Z');
    const sessionLastAct = new Date('2026-11-30T08:45:00.000Z');

    prismaMock.userSession.findMany.mockResolvedValueOnce([
      {
        id: 'sess-1',
        userId: 'user-advisor',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'branch-1',
        startedAt: sessionStart,
        lastActivityAt: sessionLastAct,
        endedAt: null,
      },
    ]);

    nameResolverMock.resolveNames.mockResolvedValueOnce(
      new Map([['user-advisor', 'Ana Asesora']]),
    );

    // Últimos registros
    prismaMock.inquiry.findFirst.mockResolvedValueOnce({
      id: 'inq-99',
      createdAt: new Date('2026-11-30T08:15:00.000Z'),
    });
    prismaMock.reservation.findFirst.mockResolvedValueOnce(null);
    prismaMock.rental.findFirst.mockResolvedValueOnce({
      id: 'rent-88',
      createdAt: new Date('2026-11-30T08:20:00.000Z'),
    });
    prismaMock.rentalReturn.findFirst.mockResolvedValueOnce(null);

    // Promedios: consulta que duró 10 min
    prismaMock.inquiry.findMany.mockResolvedValueOnce([
      {
        createdAt: new Date('2026-11-30T08:00:00.000Z'),
        quickCompletedAt: new Date('2026-11-30T08:10:00.000Z'),
        quotations: [],
      },
    ]);

    // Promedios: alquiler que duró 25 min hasta entrega
    prismaMock.rental.findMany.mockResolvedValueOnce([
      {
        createdAt: new Date('2026-11-30T08:00:00.000Z'),
        updatedAt: new Date('2026-11-30T08:25:00.000Z'),
      },
    ]);

    prismaMock.rentalReturn.findMany.mockResolvedValueOnce([]);

    const result = await handler.execute({
      organizationId: 'org-1',
      companyId: 'comp-1',
      roleId: 'GERENCIA',
      firebaseUid: 'user-boss',
    });

    expect(result.totalUsers).toBe(1);
    expect(result.items).toHaveLength(1);

    const userItem = result.items[0];
    expect(userItem.userId).toBe('user-advisor');
    expect(userItem.userName).toBe('Ana Asesora');
    expect(userItem.lastLoginAt).toBe(sessionStart.toISOString());
    expect(userItem.lastActivityAt).toBe(sessionLastAct.toISOString());
    expect(userItem.sessionsCount).toBe(1);
    expect(userItem.sessions[0].id).toBe('sess-1');

    expect(userItem.lastRecords.inquiry?.id).toBe('inq-99');
    expect(userItem.lastRecords.rental?.id).toBe('rent-88');
    expect(userItem.lastRecords.reservation).toBeNull();

    expect(userItem.processAverages.inquiryDurationMinutes).toBe(10);
    expect(userItem.processAverages.rentalDurationMinutes).toBe(25);
    expect(userItem.processAverages.returnDurationMinutes).toBeNull();
  });
});
