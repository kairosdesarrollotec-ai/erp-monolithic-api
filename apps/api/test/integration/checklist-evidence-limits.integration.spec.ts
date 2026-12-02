import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaRentalEvidenceRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-evidence.repository';
import { RecordEvidenceHandler } from '../../src/modules/rentals/application/commands/record-evidence.handler';
import { RecordEvidenceCommand } from '../../src/modules/rentals/application/commands/record-evidence.command';
import { PrismaReturnRepository } from '../../src/modules/returns/infrastructure/persistence/prisma-return.repository';
import { PrismaReturnDamagePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-damage.persistence';
import { PrismaImmobilizationChargePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-immobilization-charge.persistence';
import { PrismaReturnEvidencePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-evidence.persistence';
import { ReturnAccessService } from '../../src/modules/returns/application/services/return-access.service';
import { RecordReturnEvidenceHandler } from '../../src/modules/returns/application/commands/record-return-evidence.handler';
import { RecordReturnEvidenceCommand } from '../../src/modules/returns/application/commands/record-return-evidence.command';
import { SystemClock } from '../../src/common/application/ports/clock.port';

/**
 * API-1 / A1 (2-dic-2026) — Pruebas de integración en PostgreSQL real (`kairos_verify`):
 * - Tope estricto de 35 fotos y 3 videos de checklist en entrega y devolución (422 CHECKLIST_PHOTO_LIMIT_EXCEEDED / CHECKLIST_VIDEO_LIMIT_EXCEEDED).
 * - Zonas excluidas (FUEL_LEVEL, ODOMETER, ALCOHOL_TEST, MTC, RENIEC_RECORD) aceptadas aunque el checklist esté en 35 fotos.
 * - Subidas paralelas concurrentes serializadas con `FOR UPDATE` sin sobrepasar 35 fotos.
 */
describe('API-1 / A1: Topes de checklist (35 fotos / 3 videos), zonas excluidas y concurrencia (Postgres real)', () => {
  jest.setTimeout(30000);

  let db: TestDatabase;
  let prisma: PrismaClient;
  let ps: PrismaService;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const vehicle1 = randomUUID();
  const vehicle2 = randomUUID();
  const rentalId = randomUUID();
  const rentalForReturnId = randomUUID();
  const returnId = randomUUID();
  const UID_CAMPO = `uid-a1-campo-${randomUUID().slice(0, 8)}`;

  let roleIds: Map<string, string>;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa A1' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede A1' } });
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente A1',
        documentType: 'DNI',
        documentNumber: `A1${randomUUID().slice(0, 6)}`,
        status: 'VERDE',
      },
    });
    await prisma.vehicle.createMany({
      data: [
        {
          id: vehicle1,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          plate: `A1A-${vehicle1.slice(0, 4).toUpperCase()}`,
          brand: 'Kia',
          model: 'Rio',
          depositMinimum: 500,
        },
        {
          id: vehicle2,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          plate: `A1B-${vehicle2.slice(0, 4).toUpperCase()}`,
          brand: 'Kia',
          model: 'Rio',
          depositMinimum: 500,
        },
      ],
    });
    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId: vehicle1,
        planCode: 'NORMAL',
        status: 'PENDING_DELIVERY',
        startAt: new Date('2026-12-02T10:00:00Z'),
        expectedEndAt: new Date('2026-12-05T10:00:00Z'),
        createdBy: UID_CAMPO,
        updatedBy: UID_CAMPO,
      },
    });
    await prisma.rental.create({
      data: {
        id: rentalForReturnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId: vehicle2,
        planCode: 'NORMAL',
        status: 'RETURN_IN_PROGRESS',
        startAt: new Date('2026-12-01T10:00:00Z'),
        expectedEndAt: new Date('2026-12-02T10:00:00Z'),
        createdBy: UID_CAMPO,
        updatedBy: UID_CAMPO,
      },
    });
    await prisma.rentalReturn.create({
      data: {
        id: returnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId: rentalForReturnId,
        vehicleId: vehicle2,
        customerId: customer,
        status: 'INSPECCION',
        custodyHolder: 'VELOXRENT',
        scheduledAt: new Date('2026-12-02T10:00:00Z'),
        createdBy: UID_CAMPO,
        updatedBy: UID_CAMPO,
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
    const rentalRepo = new PrismaRentalRepository(
      ps,
      new PrismaRentalExtensionPersistence(ps),
      new PrismaRentalNotaryContractPersistence(ps),
      new SystemClock(),
    );
    const rentalEvidenceRepo = new PrismaRentalEvidenceRepository(ps);
    const returnRepo = new PrismaReturnRepository(
      ps,
      new PrismaReturnDamagePersistence(ps),
      new PrismaImmobilizationChargePersistence(ps),
      new PrismaReturnEvidencePersistence(ps),
    );
    const returnAccess = new ReturnAccessService(workContext, matrixAuth);
    return {
      recordRentalEvidence: new RecordEvidenceHandler(rentalEvidenceRepo, rentalRepo, workContext, matrixAuth),
      recordReturnEvidence: new RecordReturnEvidenceHandler(returnAccess, returnRepo),
    };
  }

  it('devolución: rechaza 36.ª foto (422 CHECKLIST_PHOTO_LIMIT_EXCEEDED), acepta FUEL_LEVEL/ODOMETER y serializa subidas paralelas', async () => {
    const { recordReturnEvidence } = buildHandlers();

    // Precargar 33 fotos de checklist
    await prisma.returnEvidence.createMany({
      data: Array.from({ length: 33 }, (_, i) => ({
        organizationId: org,
        operatingCompanyId: company,
        returnId,
        type: 'PHOTO',
        zone: 'FRONTAL',
        objectUrl: `https://storage.googleapis.com/kairos-test/companies/${company}/returns/${returnId}/pre_${i}.jpg`,
        uploadedBy: UID_CAMPO,
      })),
    });

    // Disparar 8 subidas concurrentes -> solo 2 deben pasar (33 + 2 = 35), 6 deben fallar con CHECKLIST_PHOTO_LIMIT_EXCEEDED
    const parallel = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        recordReturnEvidence.execute(
          new RecordReturnEvidenceCommand(
            returnId,
            UID_CAMPO,
            company,
            branch,
            'PHOTO',
            'LATERAL_IZQUIERDO',
            `https://storage.googleapis.com/kairos-test/companies/${company}/returns/${returnId}/race_${i}.jpg`,
          ),
        ),
      ),
    );

    const fulfilled = parallel.filter((r) => r.status === 'fulfilled');
    const rejected = parallel.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(6);
    for (const r of rejected) {
      expect(r.reason).toMatchObject({ code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED' });
    }

    // 36.ª foto explícita de checklist sigue siendo rechazada
    await expect(
      recordReturnEvidence.execute(
        new RecordReturnEvidenceCommand(
          returnId,
          UID_CAMPO,
          company,
          branch,
          'PHOTO',
          'POSTERIOR',
          `https://storage.googleapis.com/kairos-test/companies/${company}/returns/${returnId}/photo_36.jpg`,
        ),
      ),
    ).rejects.toMatchObject({ code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED' });

    // Zonas excluidas FUEL_LEVEL y ODOMETER SÍ se aceptan aunque el checklist ya esté en 35
    for (const zone of ['FUEL_LEVEL', 'ODOMETER'] as const) {
      const saved = await recordReturnEvidence.execute(
        new RecordReturnEvidenceCommand(
          returnId,
          UID_CAMPO,
          company,
          branch,
          'PHOTO',
          zone,
          `https://storage.googleapis.com/kairos-test/companies/${company}/returns/${returnId}/photo_${zone.toLowerCase()}.jpg`,
        ),
      );
      expect(saved.zone).toBe(zone);
    }
  });

  it('entrega: serializa subidas paralelas en 35 fotos, rechaza 4.º video (CHECKLIST_VIDEO_LIMIT_EXCEEDED) y acepta FUEL_LEVEL/ODOMETER', async () => {
    const { recordRentalEvidence } = buildHandlers();

    await prisma.rentalEvidence.createMany({
      data: Array.from({ length: 34 }, (_, i) => ({
        organizationId: org,
        operatingCompanyId: company,
        rentalId,
        type: 'PHOTO',
        zone: 'FRONTAL',
        objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/pre_${i}.jpg`,
        uploadedBy: UID_CAMPO,
      })),
    });

    // 5 subidas paralelas -> solo 1 pasa (34 + 1 = 35), 4 fallan con CHECKLIST_PHOTO_LIMIT_EXCEEDED
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        recordRentalEvidence.execute(
          new RecordEvidenceCommand(
            rentalId,
            UID_CAMPO,
            company,
            branch,
            'PHOTO',
            'INTERIOR',
            `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/race_${i}.jpg`,
          ),
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failures).toHaveLength(4);
    for (const f of failures) {
      expect(f.reason).toMatchObject({ code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED' });
    }

    // FUEL_LEVEL y ODOMETER se aceptan con 35 fotos ya presentes
    for (const zone of ['FUEL_LEVEL', 'ODOMETER'] as const) {
      const saved = await recordRentalEvidence.execute(
        new RecordEvidenceCommand(
          rentalId,
          UID_CAMPO,
          company,
          branch,
          'PHOTO',
          zone,
          `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/${zone.toLowerCase()}.jpg`,
        ),
      );
      expect(saved.zone).toBe(zone);
    }

    // 3 videos pasan, el 4.º falla con CHECKLIST_VIDEO_LIMIT_EXCEEDED
    for (let i = 1; i <= 3; i++) {
      await recordRentalEvidence.execute(
        new RecordEvidenceCommand(
          rentalId,
          UID_CAMPO,
          company,
          branch,
          'VIDEO',
          'INTERIOR',
          `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/v${i}.mp4`,
          undefined,
          310,
        ),
      );
    }
    await expect(
      recordRentalEvidence.execute(
        new RecordEvidenceCommand(
          rentalId,
          UID_CAMPO,
          company,
          branch,
          'VIDEO',
          'INTERIOR',
          `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/v4.mp4`,
          undefined,
          310,
        ),
      ),
    ).rejects.toMatchObject({ code: 'CHECKLIST_VIDEO_LIMIT_EXCEEDED' });
  });
});
