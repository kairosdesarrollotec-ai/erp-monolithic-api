import {
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from './user-actor-name-resolver.service';

describe('UserActorNameResolverService', () => {
  let resolver: UserActorNameResolverService;
  let prismaMock: {
    employee: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
  };
  let identityLookupMock: {
    findUsersByUids: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      employee: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    identityLookupMock = {
      findUsersByUids: jest.fn().mockResolvedValue({}),
    };
    resolver = new UserActorNameResolverService(
      prismaMock as never,
      identityLookupMock as never,
    );
  });

  it('sin ficha vinculada devuelve el correo de Firebase como correo y nombre', async () => {
    prismaMock.employee.findMany.mockResolvedValue([]);
    identityLookupMock.findUsersByUids.mockResolvedValueOnce({
      'uid-sin-ficha': { email: 'operador@kairos.pe', name: 'Operador FB' },
    });

    const actor = await resolver.resolveActor('uid-sin-ficha', 'comp-1');
    expect(actor).toEqual({
      correo: 'operador@kairos.pe',
      nombre: 'operador@kairos.pe',
    });
    expect(identityLookupMock.findUsersByUids).toHaveBeenCalledWith(['uid-sin-ficha']);
  });

  it('con ficha vinculada devuelve correo de Firebase y Employee.fullName como nombre', async () => {
    prismaMock.employee.findMany.mockResolvedValueOnce([
      {
        firebaseUid: 'user-123',
        fullName: 'Carlos Mendoza',
        email: 'carlos.ficha@veloxrent.pe',
      },
    ]);
    identityLookupMock.findUsersByUids.mockResolvedValueOnce({
      'user-123': { email: 'carlos.cuenta@veloxrent.pe', name: 'Carlos' },
    });

    const actor = await resolver.resolveActor('user-123', 'comp-1');
    expect(actor).toEqual({
      correo: 'carlos.cuenta@veloxrent.pe',
      nombre: 'Carlos Mendoza',
    });
    expect(await resolver.resolveName('user-123', 'comp-1')).toBe('Carlos Mendoza');
  });

  it('usa caché en memoria para subsecuentes consultas exitosas del mismo usuario', async () => {
    prismaMock.employee.findMany.mockResolvedValueOnce([
      {
        firebaseUid: 'user-123',
        fullName: 'Carlos Mendoza',
        email: 'carlos@veloxrent.pe',
      },
    ]);
    identityLookupMock.findUsersByUids.mockResolvedValueOnce({
      'user-123': { email: 'carlos@veloxrent.pe', name: null },
    });

    const first = await resolver.resolveActor('user-123', 'comp-1');
    const second = await resolver.resolveActor('user-123', 'comp-1');

    expect(first).toEqual({ correo: 'carlos@veloxrent.pe', nombre: 'Carlos Mendoza' });
    expect(second).toEqual({ correo: 'carlos@veloxrent.pe', nombre: 'Carlos Mendoza' });
    expect(prismaMock.employee.findMany).toHaveBeenCalledTimes(1);
    expect(identityLookupMock.findUsersByUids).toHaveBeenCalledTimes(1);
  });

  it('cuando Firebase está caído usa respaldo de Employee o Usuario no identificado y NO guarda en caché', async () => {
    prismaMock.employee.findMany
      .mockResolvedValueOnce([
        { firebaseUid: 'uid-emp', fullName: 'Ana Torres', email: 'ana@kairos.pe' },
      ])
      .mockResolvedValueOnce([]) // búsqueda global para uid-no-emp
      .mockResolvedValueOnce([
        { firebaseUid: 'uid-emp', fullName: 'Ana Torres', email: 'ana@kairos.pe' },
      ])
      .mockResolvedValueOnce([]);
    identityLookupMock.findUsersByUids
      .mockRejectedValueOnce(new Error('Firebase Auth unavailable'))
      .mockResolvedValueOnce({
        'uid-emp': { email: 'ana.fb@kairos.pe', name: null },
        'uid-no-emp': { email: 'recuperado@kairos.pe', name: null },
      });

    const failedBatch = await resolver.resolveActors(['uid-emp', 'uid-no-emp'], 'comp-1');
    expect(failedBatch.get('uid-emp')).toEqual({
      correo: 'ana@kairos.pe',
      nombre: 'Ana Torres',
    });
    expect(failedBatch.get('uid-no-emp')).toEqual({
      correo: null,
      nombre: UNKNOWN_ACTOR_LABEL,
    });

    // Como Firebase falló, NO quedó cacheado: la segunda llamada vuelve a consultar Firebase
    const recoveredBatch = await resolver.resolveActors(['uid-emp', 'uid-no-emp'], 'comp-1');
    expect(recoveredBatch.get('uid-emp')).toEqual({
      correo: 'ana.fb@kairos.pe',
      nombre: 'Ana Torres',
    });
    expect(recoveredBatch.get('uid-no-emp')).toEqual({
      correo: 'recuperado@kairos.pe',
      nombre: 'recuperado@kairos.pe',
    });
    expect(identityLookupMock.findUsersByUids).toHaveBeenCalledTimes(2);
  });

  it('nunca devuelve fragmentos de uid cuando no existe ficha ni cuenta en Firebase', async () => {
    prismaMock.employee.findMany.mockResolvedValue([]);
    identityLookupMock.findUsersByUids.mockResolvedValueOnce({
      abc12345extra: { email: null, name: null },
    });

    const actor = await resolver.resolveActor('abc12345extra', 'comp-1');
    expect(actor).toEqual({
      correo: null,
      nombre: UNKNOWN_ACTOR_LABEL,
    });
    expect(actor?.nombre).not.toContain('abc12345');
  });

  it('resolveNames por lote aprovecha caché y busca solo los faltantes', async () => {
    prismaMock.employee.findMany.mockResolvedValueOnce([
      { firebaseUid: 'user-cached', fullName: 'Ana Torres', email: 'ana@veloxrent.pe' },
    ]);
    identityLookupMock.findUsersByUids.mockResolvedValueOnce({
      'user-cached': { email: 'ana@veloxrent.pe', name: null },
    });
    await resolver.resolveName('user-cached', 'comp-1');

    prismaMock.employee.findMany
      .mockResolvedValueOnce([
        { firebaseUid: 'user-batch-1', fullName: 'Pedro Perez', email: 'p@test.com' },
      ])
      .mockResolvedValueOnce([]);
    identityLookupMock.findUsersByUids.mockResolvedValueOnce({
      'user-batch-1': { email: 'p@test.com', name: null },
      'user-not-found-xyz': { email: 'sinficha@test.com', name: null },
    });

    const map = await resolver.resolveNames(
      ['user-cached', 'user-batch-1', 'user-not-found-xyz'],
      'comp-1',
    );

    expect(map.get('user-cached')).toBe('Ana Torres');
    expect(map.get('user-batch-1')).toBe('Pedro Perez');
    expect(map.get('user-not-found-xyz')).toBe('sinficha@test.com');
  });
});
