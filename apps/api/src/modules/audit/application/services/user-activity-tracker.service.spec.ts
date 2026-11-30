import { UserActivityTrackerService } from './user-activity-tracker.service';

describe('UserActivityTrackerService', () => {
  let service: UserActivityTrackerService;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      userSession: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'sess-123', ...data })),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({ id: 'sess-123' }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'audit-123' }),
      },
    };
    service = new UserActivityTrackerService(prismaMock);
  });

  const baseInput = {
    userId: 'user-001',
    organizationId: 'org-001',
    companyId: 'comp-001',
    branchId: 'branch-001',
    ipAddress: '127.0.0.1',
    userAgent: 'Mozilla/5.0',
  };

  it('primer request del usuario crea una nueva sesión y evento SESSION_STARTED', async () => {
    const t0 = new Date('2026-11-30T10:00:00Z');
    const result = await service.trackActivity({ ...baseInput, now: t0 });

    expect(result.isNewSession).toBe(true);
    expect(result.sessionId).toBe('sess-123');
    expect(prismaMock.userSession.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-001',
        organizationId: 'org-001',
        operatingCompanyId: 'comp-001',
        branchId: 'branch-001',
        startedAt: t0,
        lastActivityAt: t0,
      }),
    });
    expect(prismaMock.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorUserId: 'user-001',
        entityType: 'user_session',
        entityId: 'sess-123',
        action: 'SESSION_STARTED',
      }),
    });
  });

  it('requests consecutivos dentro de 5 minutos NO escriben en base de datos (throttle 5 min)', async () => {
    const t0 = new Date('2026-11-30T10:00:00Z');
    await service.trackActivity({ ...baseInput, now: t0 });

    // Request 2 minutos después
    const t1 = new Date('2026-11-30T10:02:00Z');
    const r1 = await service.trackActivity({ ...baseInput, now: t1 });

    expect(r1.isNewSession).toBe(false);
    expect(r1.sessionId).toBe('sess-123');
    // userSession.update NO debe haberse llamado porque pasaron sólo 2 minutos (< 5 min)
    expect(prismaMock.userSession.update).not.toHaveBeenCalled();

    // Request 4 minutos después
    const t2 = new Date('2026-11-30T10:04:00Z');
    const r2 = await service.trackActivity({ ...baseInput, now: t2 });
    expect(r2.isNewSession).toBe(false);
    expect(prismaMock.userSession.update).not.toHaveBeenCalled();
  });

  it('request tras 5 minutos pero dentro de 30 minutos SI persiste en base de datos', async () => {
    const t0 = new Date('2026-11-30T10:00:00Z');
    await service.trackActivity({ ...baseInput, now: t0 });

    // Request 6 minutos después
    const t1 = new Date('2026-11-30T10:06:00Z');
    const r1 = await service.trackActivity({ ...baseInput, now: t1 });

    expect(r1.isNewSession).toBe(false);
    expect(r1.sessionId).toBe('sess-123');
    expect(prismaMock.userSession.update).toHaveBeenCalledTimes(1);
    expect(prismaMock.userSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-123' },
      data: { lastActivityAt: t1 },
    });
  });

  it('request tras más de 30 minutos de inactividad inicia una NUEVA sesión', async () => {
    const t0 = new Date('2026-11-30T10:00:00Z');
    await service.trackActivity({ ...baseInput, now: t0 });

    prismaMock.userSession.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'sess-456', ...data }),
    );

    // Request 31 minutos después
    const t1 = new Date('2026-11-30T10:31:00Z');
    const r1 = await service.trackActivity({ ...baseInput, now: t1 });

    expect(r1.isNewSession).toBe(true);
    expect(r1.sessionId).toBe('sess-456');
    expect(prismaMock.userSession.create).toHaveBeenCalledTimes(2);
    expect(prismaMock.auditEvent.create).toHaveBeenCalledTimes(2);
  });

  it('cuando la memoria se reinicia, reanuda la sesión reciente de hoy si está dentro de 30 min', async () => {
    const t0 = new Date('2026-11-30T10:00:00Z');
    prismaMock.userSession.findFirst.mockResolvedValue({
      id: 'sess-db-existing',
      userId: 'user-001',
      organizationId: 'org-001',
      operatingCompanyId: 'comp-001',
      branchId: 'branch-001',
      startedAt: new Date('2026-11-30T09:40:00Z'),
      lastActivityAt: new Date('2026-11-30T09:50:00Z'),
    });

    // 10 minutos después de la última actividad registrada en DB (dentro de los 30 min)
    const result = await service.trackActivity({ ...baseInput, now: t0 });

    expect(result.isNewSession).toBe(false);
    expect(result.sessionId).toBe('sess-db-existing');
    expect(prismaMock.userSession.create).not.toHaveBeenCalled();
  });
});
