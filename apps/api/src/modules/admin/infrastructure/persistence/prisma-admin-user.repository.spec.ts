import { PrismaAdminUserRepository } from './prisma-admin-user.repository';
import { PrismaService } from '../../../../common/persistence/prisma.service';

describe('PrismaAdminUserRepository.findLastLoginByUids', () => {
  let repository: PrismaAdminUserRepository;
  let prismaMock: {
    userSession: { findMany: jest.Mock };
    auditEvent: { findMany: jest.Mock };
    userCompanyAssignment: { findMany: jest.Mock };
    userProfile: { findMany: jest.Mock };
    branch: { findFirst: jest.Mock };
    company: { findFirst: jest.Mock; findMany: jest.Mock };
  };

  beforeEach(() => {
    prismaMock = {
      userSession: { findMany: jest.fn().mockResolvedValue([]) },
      auditEvent: { findMany: jest.fn().mockResolvedValue([]) },
      userCompanyAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      userProfile: { findMany: jest.fn().mockResolvedValue([]) },
      branch: { findFirst: jest.fn() },
      company: { findFirst: jest.fn(), findMany: jest.fn() },
    };
    repository = new PrismaAdminUserRepository(prismaMock as unknown as PrismaService);
  });

  it('retorna startedAt de user_sessions cuando el usuario tiene sesión activa/registrada', async () => {
    const sessionDate = new Date('2026-11-28T14:30:00Z');
    prismaMock.userSession.findMany.mockResolvedValue([
      { userId: 'uid-con-sesion', startedAt: sessionDate },
    ]);

    const result = await repository.findLastLoginByUids(['uid-con-sesion']);

    expect(result['uid-con-sesion']).toEqual(sessionDate);
    expect(prismaMock.auditEvent.findMany).not.toHaveBeenCalled();
  });

  it('usuario sin fila en user_sessions pero con un LOGIN_ATTEMPT con outcome SUCCESS devuelve esa fecha', async () => {
    const loginDate = new Date('2026-11-25T09:15:00Z');
    prismaMock.userSession.findMany.mockResolvedValue([]);
    prismaMock.auditEvent.findMany.mockResolvedValue([
      {
        actorUserId: 'uid-sin-sesion',
        entityType: 'auth',
        entityId: 'asesor@veloxrent.pe',
        action: 'LOGIN_ATTEMPT',
        changes: { outcome: 'SUCCESS' },
        createdAt: loginDate,
      },
    ]);

    const result = await repository.findLastLoginByUids(
      ['uid-sin-sesion'],
      { 'uid-sin-sesion': 'asesor@veloxrent.pe' },
    );

    expect(result['uid-sin-sesion']).toEqual(loginDate);
  });

  it('un LOGIN_ATTEMPT con outcome FAILURE NO cuenta como ingreso', async () => {
    prismaMock.userSession.findMany.mockResolvedValue([]);
    prismaMock.auditEvent.findMany.mockResolvedValue([
      {
        actorUserId: null,
        entityType: 'auth',
        entityId: 'intruso@veloxrent.pe',
        action: 'LOGIN_ATTEMPT',
        changes: { outcome: 'FAILURE', reason: 'INVALID_CREDENTIALS' },
        createdAt: new Date('2026-11-29T10:00:00Z'),
      },
    ]);

    const result = await repository.findLastLoginByUids(
      ['uid-fallido'],
      { 'uid-fallido': 'intruso@veloxrent.pe' },
    );

    expect(result['uid-fallido']).toBeNull();
  });

  it('resuelve LOGIN_ATTEMPT con outcome SUCCESS cuando actorUserId es null pero coincide el email en entityId', async () => {
    const loginDate = new Date('2026-11-20T08:00:00Z');
    prismaMock.userSession.findMany.mockResolvedValue([]);
    prismaMock.auditEvent.findMany.mockResolvedValue([
      {
        actorUserId: null,
        entityType: 'auth',
        entityId: 'usuario@veloxrent.pe',
        action: 'LOGIN_ATTEMPT',
        changes: { outcome: 'SUCCESS' },
        createdAt: loginDate,
      },
    ]);

    const result = await repository.findLastLoginByUids(
      ['uid-antiguo'],
      { 'uid-antiguo': 'usuario@veloxrent.pe' },
    );

    expect(result['uid-antiguo']).toEqual(loginDate);
  });

  it('toma la fecha más reciente cuando hay tanto SESSION_STARTED como LOGIN_ATTEMPT SUCCESS', async () => {
    const sessionDate = new Date('2026-11-26T12:00:00Z');
    const earlierLogin = new Date('2026-11-20T10:00:00Z');
    prismaMock.userSession.findMany.mockResolvedValue([]);
    prismaMock.auditEvent.findMany.mockResolvedValue([
      {
        actorUserId: 'uid-mixto',
        entityType: 'user_session',
        entityId: 'sess-1',
        action: 'SESSION_STARTED',
        changes: null,
        createdAt: sessionDate,
      },
      {
        actorUserId: 'uid-mixto',
        entityType: 'auth',
        entityId: 'mixto@veloxrent.pe',
        action: 'LOGIN_ATTEMPT',
        changes: { outcome: 'SUCCESS' },
        createdAt: earlierLogin,
      },
    ]);

    const result = await repository.findLastLoginByUids(
      ['uid-mixto'],
      { 'uid-mixto': 'mixto@veloxrent.pe' },
    );

    expect(result['uid-mixto']).toEqual(sessionDate);
  });

  it('retorna null para un usuario sin sesiones ni eventos de auditoría', async () => {
    prismaMock.userSession.findMany.mockResolvedValue([]);
    prismaMock.auditEvent.findMany.mockResolvedValue([]);

    const result = await repository.findLastLoginByUids(['uid-vacio']);

    expect(result['uid-vacio']).toBeNull();
  });

  it('retorna objeto vacío cuando se pasa un arreglo vacío', async () => {
    const result = await repository.findLastLoginByUids([]);
    expect(result).toEqual({});
    expect(prismaMock.userSession.findMany).not.toHaveBeenCalled();
    expect(prismaMock.auditEvent.findMany).not.toHaveBeenCalled();
  });
});
