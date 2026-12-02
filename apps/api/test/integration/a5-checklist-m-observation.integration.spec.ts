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
import { SystemClock } from '../../src/common/application/ports/clock.port';

/**
 * API-1 / A5 (2-dic-2026) — Prueba de integración en PostgreSQL real (`kairos_verify`):
 * - Rechaza con 422 CHECKLIST_ITEM_OBSERVATION_REQUIRED ítems en 'M' de FIV/FCKE sin observación >= 5 caracteres.
 * - Persiste `observation` por ítem y crea automáticamente el FORMATO_05_RIO con ese texto exacto.
 */
describe('API-1 / A5: Observación obligatoria (>= 5 chars) para ítems M en FIV/FCKE y propagación a RIO (Postgres real)', () => {
  jest.setTimeout(30000);

  let db: TestDatabase;
  let prisma: PrismaClient;
  let ps: PrismaService;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const vehicle = randomUUID();
  const UID_GER = `uid-a5-ger-${randomUUID().slice(0, 8)}`;

  let roleIds: Map<string, string>;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa A5' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede A5' } });
    await prisma.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `A5-${vehicle.slice(0, 5).toUpperCase()}`,
        brand: 'Kia',
        model: 'Rio',
        depositMinimum: 500,
      },
    });
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('rechaza M sin observación (>= 5 chars) y crea RIO automático con la observación por ítem', async () => {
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
    const handler = new RecordVehicleOperationalFormatHandler(
      new FleetAccessService(workContext, matrixAuth),
      ps,
      new SystemClock(),
    );

    // 1. FIV con M y observación de 4 chars -> 422 CHECKLIST_ITEM_OBSERVATION_REQUIRED
    await expect(
      handler.execute({
        firebaseUid: UID_GER,
        companyId: company,
        branchId: branch,
        vehicleId: vehicle,
        formatType: 'FORMATO_02_FIV',
        processType: 'RENTAL',
        processId: randomUUID(),
        data: {
          fiv_faros_luces: 'M',
          itemObservations: { fiv_faros_luces: 'roto' },
        },
        performedBy: UID_GER,
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED',
        items: ['fiv_faros_luces'],
      },
    });

    // 2. FCKE con dos ítems M y observaciones por ítem válidas -> guarda FCKE y crea 2 RIO con textos exactos
    const saved = await handler.execute({
      firebaseUid: UID_GER,
      companyId: company,
      branchId: branch,
      vehicleId: vehicle,
      formatType: 'FORMATO_08_FCKE',
      processType: 'RENTAL',
      processId: randomUUID(),
      data: {
        fcke_extintor: { status: 'M', observation: 'Extintor vencido desde noviembre' },
        fcke_botiquin: { status: 'M', observation: 'Faltan gasas y alcohol en botiquín' },
      },
      performedBy: UID_GER,
    });

    const rios = await prisma.vehicleOperationalRecord.findMany({
      where: { vehicleId: vehicle, formatType: 'FORMATO_05_RIO', sourceRecordId: saved.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rios).toHaveLength(2);
    expect(rios.map((r) => r.observations).sort()).toEqual([
      'Extintor vencido desde noviembre',
      'Faltan gasas y alcohol en botiquín',
    ]);
  });
});
