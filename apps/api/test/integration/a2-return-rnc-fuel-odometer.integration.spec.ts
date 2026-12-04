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
import { PrismaReturnRepository } from '../../src/modules/returns/infrastructure/persistence/prisma-return.repository';
import { PrismaReturnDamagePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-damage.persistence';
import { PrismaImmobilizationChargePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-immobilization-charge.persistence';
import { PrismaReturnEvidencePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-evidence.persistence';
import { ReturnAccessService } from '../../src/modules/returns/application/services/return-access.service';
import { RecordReturnEvidenceHandler } from '../../src/modules/returns/application/commands/record-return-evidence.handler';
import { RecordReturnEvidenceCommand } from '../../src/modules/returns/application/commands/record-return-evidence.command';
import { SystemClock } from '../../src/common/application/ports/clock.port';

/**
 * API-1 / A2 (2-dic-2026) — Prueba de integración en PostgreSQL real (`kairos_verify`):
 * - `POST /returns/{id}/evidence` acepta zonas `FUEL_LEVEL` y `ODOMETER`.
 * - `FORMATO_06_RNC` con `processType: 'RETURN'` informa `missingZones` exactas (`FUEL_LEVEL`, `ODOMETER` o ambas) y se desbloquea al subir ambas fotos en `return_evidence`.
 */
describe('API-1 / A2: Fotos FUEL_LEVEL y ODOMETER en devolución + RNC missingZones (Postgres real)', () => {
  jest.setTimeout(30000);

  let db: TestDatabase;
  let prisma: PrismaClient;
  let ps: PrismaService;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const vehicle = randomUUID();
  const rentalId = randomUUID();
  const returnId = randomUUID();
  const UID_GER = `uid-a2-ger-${randomUUID().slice(0, 8)}`;

  let roleIds: Map<string, string>;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa A2' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede A2' } });
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente A2',
        documentType: 'DNI',
        documentNumber: `A2${randomUUID().slice(0, 6)}`,
        status: 'VERDE',
      },
    });
    await prisma.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `A2-${vehicle.slice(0, 5).toUpperCase()}`,
        brand: 'Kia',
        model: 'Rio',
        depositMinimum: 500,
        fuelMaxLines: 16,
      },
    });
    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId: vehicle,
        planCode: 'NORMAL',
        status: 'RETURN_IN_PROGRESS',
        startAt: new Date('2026-12-01T10:00:00Z'),
        expectedEndAt: new Date('2026-12-02T10:00:00Z'),
        createdBy: UID_GER,
        updatedBy: UID_GER,
      },
    });
    await prisma.rentalReturn.create({
      data: {
        id: returnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId,
        vehicleId: vehicle,
        customerId: customer,
        status: 'INSPECCION',
        custodyHolder: 'VELOXRENT',
        scheduledAt: new Date('2026-12-02T10:00:00Z'),
        createdBy: UID_GER,
        updatedBy: UID_GER,
      },
    });
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('devuelve missingZones paso a paso y permite guardar FORMATO_06_RNC de devolución al subir FUEL_LEVEL y ODOMETER', async () => {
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
    const returnRepo = new PrismaReturnRepository(
      ps,
      new PrismaReturnDamagePersistence(ps),
      new PrismaImmobilizationChargePersistence(ps),
      new PrismaReturnEvidencePersistence(ps),
    );
    const recordReturnEvidence = new RecordReturnEvidenceHandler(new ReturnAccessService(workContext, matrixAuth), returnRepo);
    const recordFormat = new RecordVehicleOperationalFormatHandler(
      new FleetAccessService(workContext, matrixAuth),
      ps,
      new SystemClock(),
    );

    const rncCmd = {
      firebaseUid: UID_GER,
      companyId: company,
      branchId: branch,
      vehicleId: vehicle,
      formatType: 'FORMATO_06_RNC',
      processType: 'RETURN',
      processId: returnId,
      odometerKm: 15200,
      fuelLevelLines: 8,
      data: {},
      performedBy: UID_GER,
    };

    // 1. Sin fotos -> faltan ambas zonas
    await expect(recordFormat.execute(rncCmd)).rejects.toMatchObject({
      response: {
        code: 'FUEL_AND_ODOMETER_PHOTOS_REQUIRED',
        missingZones: ['FUEL_LEVEL', 'ODOMETER'],
      },
    });

    // 2. Subir solo FUEL_LEVEL en return_evidence -> falta solo ODOMETER
    await recordReturnEvidence.execute(
      new RecordReturnEvidenceCommand(
        returnId,
        UID_GER,
        company,
        branch,
        'PHOTO',
        'FUEL_LEVEL',
        `https://storage.googleapis.com/kairos-test/companies/${company}/returns/${returnId}/fuel.jpg`,
      ),
    );

    await expect(recordFormat.execute(rncCmd)).rejects.toMatchObject({
      response: {
        code: 'FUEL_AND_ODOMETER_PHOTOS_REQUIRED',
        missingZones: ['ODOMETER'],
      },
    });

    // 3. Subir ODOMETER en return_evidence -> RNC de devolución guarda correctamente
    await recordReturnEvidence.execute(
      new RecordReturnEvidenceCommand(
        returnId,
        UID_GER,
        company,
        branch,
        'PHOTO',
        'ODOMETER',
        `https://storage.googleapis.com/kairos-test/companies/${company}/returns/${returnId}/odo.jpg`,
      ),
    );

    const saved = await recordFormat.execute(rncCmd);
    expect(saved.formatType).toBe('FORMATO_06_RNC');
    expect(saved.processType).toBe('RETURN');
    expect(saved.processId).toBe(returnId);
  });
});
