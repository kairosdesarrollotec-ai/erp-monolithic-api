import { UserActorNameResolverService } from './user-actor-name-resolver.service';

describe('UserActorNameResolverService', () => {
  let resolver: UserActorNameResolverService;
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      employee: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
    };
    resolver = new UserActorNameResolverService(prismaMock);
  });

  it('resuelve nombre desde Employee.fullName si existe', async () => {
    prismaMock.employee.findFirst.mockResolvedValueOnce({
      fullName: 'Carlos Mendoza',
      email: 'carlos@veloxrent.pe',
    });

    const name = await resolver.resolveName('user-123', 'comp-1');
    expect(name).toBe('Carlos Mendoza');
    expect(prismaMock.employee.findFirst).toHaveBeenCalledWith({
      where: {
        firebaseUid: 'user-123',
        operatingCompanyId: 'comp-1',
      },
      select: { fullName: true, email: true },
    });
  });

  it('usa caché en memoria para subsecuentes consultas del mismo usuario', async () => {
    prismaMock.employee.findFirst.mockResolvedValueOnce({
      fullName: 'Carlos Mendoza',
      email: 'carlos@veloxrent.pe',
    });

    const name1 = await resolver.resolveName('user-123', 'comp-1');
    const name2 = await resolver.resolveName('user-123', 'comp-1');

    expect(name1).toBe('Carlos Mendoza');
    expect(name2).toBe('Carlos Mendoza');
    expect(prismaMock.employee.findFirst).toHaveBeenCalledTimes(1);
  });

  it('usa fallback con los primeros 8 caracteres si el empleado no existe', async () => {
    prismaMock.employee.findFirst.mockResolvedValue(null);

    const name = await resolver.resolveName('abc12345extra', 'comp-1');
    expect(name).toBe('Usuario abc12345');
  });

  it('resolveNames por lote aprovecha caché y busca solo los faltantes', async () => {
    // Primero sembramos uno en caché
    prismaMock.employee.findFirst.mockResolvedValueOnce({
      fullName: 'Ana Torres',
      email: 'ana@veloxrent.pe',
    });
    await resolver.resolveName('user-cached', 'comp-1');

    // Ahora resolvemos un lote con el en caché y otros dos
    prismaMock.employee.findMany.mockResolvedValueOnce([
      { firebaseUid: 'user-batch-1', fullName: 'Pedro Perez', email: 'p@test.com' },
    ]);

    const map = await resolver.resolveNames(['user-cached', 'user-batch-1', 'user-not-found-xyz'], 'comp-1');

    expect(map.get('user-cached')).toBe('Ana Torres');
    expect(map.get('user-batch-1')).toBe('Pedro Perez');
    expect(map.get('user-not-found-xyz')).toBe('Usuario user-not');
    expect(prismaMock.employee.findMany).toHaveBeenCalledWith({
      where: {
        firebaseUid: { in: ['user-batch-1', 'user-not-found-xyz'] },
        operatingCompanyId: 'comp-1',
      },
      select: { firebaseUid: true, fullName: true, email: true },
    });
  });
});
