import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { FleetAccessService } from '../../src/modules/fleet/application/services/fleet-access.service';
import { RecordVehicleOperationalFormatHandler } from '../../src/modules/fleet/application/commands/record-vehicle-operational-format.handler';
import { ListVehicleRioHandler } from '../../src/modules/fleet/application/queries/list-vehicle-rio.handler';
import { SystemClock } from '../../src/common/application/ports/clock.port';

/**
 * Cierre Ola 2 (1-dic-2026, T6) — Prueba de integración en PostgreSQL real (`kairos_verify`)
 * para la generación automática de RIO desde FIV y la consulta paginada por cursor
 * GET /fleet/vehicles/:id/rio con filtros de proceso y fechas.
 */
describe('Flota: GET /fleet/vehicles/:id/rio con paginación por cursor y filtros (Postgres real)', () => {
  jest.setTimeout(30000);

  let db: TestDatabase;
  let prisma: PrismaClient;
  let ps: PrismaService;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const vehicleId = randomUUID();
  const UID_GERENTE = `uid-rio-ger-${randomUUID().slice(0, 8)}`;

  let roleIds: Map<string, string>;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa RIO Test' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede RIO' } });
    await prisma.vehicle.create({
      data: {
        id: vehicleId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `RIO-${randomUUID().slice(0, 4).toUpperCase()}`,
        brand: 'Toyota',
        model: 'Yaris',
        year: 2025,
        category: 'SEDAN',
        status: 'AVAILABLE',
        dailyRate: 140,
        passengerCapacity: 5,
      },
    });
  });

  afterAll(async () => {
    await db?.stop();
  });

  function buildHandlers() {
    const workContext = {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get('GERENCIA')!,
        roleKey: 'GERENCIA',
        roleName: 'Gerencia',
      }),
    } as unknown as WorkContextAuthorizationService;
    const matrixAuth = new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps));
    const access = new FleetAccessService(workContext, matrixAuth);
    return {
      recordFormat: new RecordVehicleOperationalFormatHandler(access, ps, new SystemClock()),
      listRio: new ListVehicleRioHandler(access, ps),
    };
  }

  it('auto-crea registros RIO desde FIV y los pagina por cursor con filtros de proceso y fecha', async () => {
    const { recordFormat, listRio } = buildHandlers();

    const rentalProcessId = randomUUID();
    const returnProcessId = randomUUID();

    // 1. Registrar FIV de entrega con 2 zonas en mal estado -> auto-crea 2 registros FORMATO_05_RIO
    await recordFormat.execute({
      firebaseUid: UID_GERENTE,
      companyId: company,
      branchId: branch,
      vehicleId,
      formatType: 'FORMATO_02_FIV',
      processType: 'RENTAL',
      processId: rentalProcessId,
      data: {
        fiv_puertas_capo_cajuela: 'M',
        fiv_asientos_estado: 'M',
        zoneObservations: {
          EXTERIORES: 'Rayón en puerta delantera izquierda',
          INTERIOR: 'Mancha leve en asiento posterior',
        },
      },
      performedBy: UID_GERENTE,
      performedAt: new Date('2026-12-01T14:00:00.000Z'),
    });

    // 2. Registrar FIV de devolución en otra fecha con 1 zona en mal estado -> auto-crea 1 registro FORMATO_05_RIO
    await recordFormat.execute({
      firebaseUid: UID_GERENTE,
      companyId: company,
      branchId: branch,
      vehicleId,
      formatType: 'FORMATO_02_FIV',
      processType: 'RETURN',
      processId: returnProcessId,
      data: {
        fiv_faros_luces: 'M',
        zoneObservations: {
          EXTERIORES: 'Faro derecho con fisura',
        },
      },
      performedBy: UID_GERENTE,
      performedAt: new Date('2026-12-03T18:00:00.000Z'),
    });

    // 3. Paginación por cursor (limit = 2 -> 2 páginas, 3 elementos totales sin duplicados)
    const page1 = await listRio.execute({
      firebaseUid: UID_GERENTE,
      companyId: company,
      branchId: branch,
      vehicleId,
      limit: 2,
    });
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursorPerformedAt).not.toBeNull();
    expect(page1.nextCursorId).not.toBeNull();
    expect(page1.items[0].processType).toBe('RETURN');
    expect(page1.items[0].sourceFormatType).toBe('FORMATO_02_FIV');
    expect(page1.items[0].sourceZone).toBe('EXTERIORES');
    expect(page1.items[0].sourceItem).toBe('fiv_faros_luces');
    expect(page1.items[0].severityGrade).toBe('PENDIENTE_CLASIFICAR');

    const page2 = await listRio.execute({
      firebaseUid: UID_GERENTE,
      companyId: company,
      branchId: branch,
      vehicleId,
      limit: 2,
      cursorPerformedAt: page1.nextCursorPerformedAt!,
      cursorId: page1.nextCursorId!,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursorPerformedAt).toBeNull();
    expect(page2.nextCursorId).toBeNull();

    const allIds = [...page1.items, ...page2.items].map((i) => i.id);
    expect(new Set(allIds).size).toBe(3);

    // 4. Filtro por proceso (processType + processId)
    const byProcess = await listRio.execute({
      firebaseUid: UID_GERENTE,
      companyId: company,
      branchId: branch,
      vehicleId,
      processType: 'RENTAL',
      processId: rentalProcessId,
    });
    expect(byProcess.items).toHaveLength(2);
    expect(byProcess.items.every((i) => i.processId === rentalProcessId)).toBe(true);

    // 5. Filtro por rango de fechas (from/to date-only en Lima)
    const byDate = await listRio.execute({
      firebaseUid: UID_GERENTE,
      companyId: company,
      branchId: branch,
      vehicleId,
      from: '2026-12-03',
      to: '2026-12-03',
    });
    expect(byDate.items).toHaveLength(1);
    expect(byDate.items[0].processId).toBe(returnProcessId);
  });
});
