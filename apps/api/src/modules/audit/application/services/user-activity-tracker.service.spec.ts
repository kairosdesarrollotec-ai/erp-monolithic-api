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

  describe('Seguridad y Concurrencia', () => {
    it('(Punto 2) 5 llamadas simultáneas a trackActivity para el mismo usuario crean exactamente 1 sesión y 1 SESSION_STARTED', async () => {
      const t0 = new Date('2026-11-30T10:00:00Z');
      prismaMock.userSession.create.mockImplementation(async ({ data }: any) => {
        // Simular latencia de I/O en base de datos
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { id: 'sess-parallel-1', ...data };
      });

      const promises = Array.from({ length: 5 }, () =>
        service.trackActivity({ ...baseInput, now: t0 }),
      );

      const results = await Promise.all(promises);

      // Todos reciben un sessionId válido y apuntan a la misma sesión
      expect(results.length).toBe(5);
      const sessionIds = results.map((r) => r.sessionId);
      expect(new Set(sessionIds).size).toBe(1);
      expect(sessionIds[0]).toBe('sess-parallel-1');

      // Solo una llamada fue newSession
      const newSessions = results.filter((r) => r.isNewSession);
      expect(newSessions.length).toBe(1);

      // En BD se creó exactamente 1 sesión y 1 evento SESSION_STARTED
      expect(prismaMock.userSession.create).toHaveBeenCalledTimes(1);
      expect(prismaMock.auditEvent.create).toHaveBeenCalledTimes(1);
    });

    it('(Punto 1a) trackRequest con un header x-organization-id ajeno no crea sesión en esa organización', async () => {
      prismaMock.userCompanyAssignment = {
        findMany: jest.fn().mockResolvedValue([
          { organizationId: 'org-legitima', companyId: 'comp-legitima', branchId: 'branch-legitima' },
        ]),
      };

      const req = {
        firebaseUid: 'user-001',
        headers: {
          'x-organization-id': 'org-forjada-atacante',
          'x-company-id': 'comp-legitima',
          'x-branch-id': 'branch-legitima',
        },
      };

      await service.trackRequest(req);

      expect(prismaMock.userSession.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: 'org-legitima',
          operatingCompanyId: 'comp-legitima',
          branchId: 'branch-legitima',
        }),
      });
      expect(prismaMock.userSession.create).not.toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: 'org-forjada-atacante',
        }),
      });
    });

    it('(Punto 1b) trackRequest ignora companyId y branchId que no coinciden con asignación activa del usuario', async () => {
      prismaMock.userCompanyAssignment = {
        findMany: jest.fn().mockResolvedValue([
          { organizationId: 'org-real', companyId: 'comp-real', branchId: 'branch-real' },
        ]),
      };

      const req = {
        firebaseUid: 'user-001',
        headers: {
          'x-company-id': 'comp-ajena-no-asignada',
          'x-branch-id': 'branch-ajena-no-asignada',
        },
      };

      await service.trackRequest(req);

      expect(prismaMock.userSession.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: 'org-real',
          operatingCompanyId: 'comp-real',
          branchId: 'branch-real',
        }),
      });
    });

    it('(Punto 5) trackRequest no consulta userCompanyAssignment en BD si ya existe sesión activa en memoria', async () => {
      prismaMock.userCompanyAssignment = {
        findMany: jest.fn().mockResolvedValue([
          { organizationId: 'org-real', companyId: 'comp-real', branchId: 'branch-real' },
        ]),
      };

      const req = {
        firebaseUid: 'user-001',
        headers: {
          'x-company-id': 'comp-real',
          'x-branch-id': 'branch-real',
        },
      };

      // Primera petición: no hay memoria, consulta BD
      await service.trackRequest(req);
      expect(prismaMock.userCompanyAssignment.findMany).toHaveBeenCalledTimes(1);

      // Segunda petición consecutiva: consulta memoria, NO vuelve a consultar userCompanyAssignment
      await service.trackRequest(req);
      expect(prismaMock.userCompanyAssignment.findMany).toHaveBeenCalledTimes(1);
    });
  });
});
