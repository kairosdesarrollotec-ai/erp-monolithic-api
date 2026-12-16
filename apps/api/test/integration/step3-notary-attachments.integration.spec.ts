import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaRentalEvidenceRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-evidence.repository';
import { RequestEvidenceUploadSessionHandler } from '../../src/modules/rentals/application/commands/request-evidence-upload-session.handler';
import { RequestEvidenceUploadSessionCommand } from '../../src/modules/rentals/application/commands/request-evidence-upload-session.command';
import { RecordEvidenceHandler } from '../../src/modules/rentals/application/commands/record-evidence.handler';
import { RecordEvidenceCommand } from '../../src/modules/rentals/application/commands/record-evidence.command';
import { EvaluateNotaryHandler } from '../../src/modules/rentals/application/commands/evaluate-notary.handler';
import { EvaluateNotaryCommand } from '../../src/modules/rentals/application/commands/evaluate-notary.command';
import { GetRentalFileHandler } from '../../src/modules/rentals/application/queries/get-rental-file.handler';
import { GetRentalFileQuery } from '../../src/modules/rentals/application/queries/get-rental-file.query';
import { RentalEvidenceRemovalService } from '../../src/modules/rentals/application/services/rental-evidence-removal.service';
import { RentalEvidenceStoragePort } from '../../src/modules/rentals/application/ports/rental-evidence-storage.port';
import { SystemClock } from '../../src/common/application/ports/clock.port';

/**
 * T4 (1-dic-2026) — Pruebas de integración en PostgreSQL real (`kairos_verify`)
 * para adjuntos obligatorios del paso 3 (BIOMETRIC_SHEET y RENIEC_RECORD),
 * modalidades NOTARY y RENIEC, borrado en paso 3 y no afectación de conteos del paso 4.
 */
// El horario de notaría se evalúa con la hora de asistencia: se fija un martes 10:00 (Lima), dentro del horario,
// para que estas pruebas no dependan de la hora en que corra el CI (después de las 19:00 la matriz exige doble garantía).
const NOTARY_OPEN_AT = new Date('2026-12-15T15:00:00Z');

describe('Paso 3: Adjuntos obligatorios (BIOMETRIC_SHEET / RENIEC_RECORD) y modalidades (Postgres real)', () => {
  jest.setTimeout(30000);

  let db: TestDatabase;
  let prisma: PrismaClient;
  let ps: PrismaService;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const vehicleNormal = randomUUID();
  const vehicleHilux = randomUUID();
  const UID_GERENTE = `uid-s3-ger-${randomUUID().slice(0, 8)}`;

  let roleIds: Map<string, string>;

  const fakeStorage: RentalEvidenceStoragePort = {
    generateSignedUploadUrl: async ({ rentalId, zone, contentType }) => {
      const ext = contentType === 'application/pdf' ? 'pdf' : 'jpg';
      const objectUrl = `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/${zone.toLowerCase()}-${randomUUID()}.${ext}`;
      return { uploadUrl: `${objectUrl}?signed=write`, objectUrl };
    },
    signReadUrl: async (url) => `${url}?signed=read`,
  };

  function buildWorkContext(roleKey: 'GERENCIA' | 'PLATFORM_ADMIN' = 'GERENCIA'): WorkContextAuthorizationService {
    return {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get(roleKey)!,
        roleKey,
        roleName: roleKey,
      }),
    } as unknown as WorkContextAuthorizationService;
  }

  function buildDeps() {
    const rentalRepo = new PrismaRentalRepository(
      ps,
      new PrismaRentalExtensionPersistence(ps),
      new PrismaRentalNotaryContractPersistence(ps),
      new SystemClock(),
    );
    const evidenceRepo = new PrismaRentalEvidenceRepository(ps);
    const workContext = buildWorkContext('GERENCIA');
    const workContextAdmin = buildWorkContext('PLATFORM_ADMIN');
    const matrixAuth = new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps));
    const txManager = new PrismaTransactionManager(ps);
    const auditRepo = new PrismaAuditEventRepository(ps);
    const outboxRepo = new PrismaOutboxEventRepository(ps);

    return {
      rentalRepo,
      evidenceRepo,
      workContext,
      matrixAuth,
      uploadHandler: new RequestEvidenceUploadSessionHandler(fakeStorage, rentalRepo, workContext, matrixAuth, evidenceRepo),
      recordHandler: new RecordEvidenceHandler(evidenceRepo, rentalRepo, workContext, matrixAuth),
      evaluateHandler: new EvaluateNotaryHandler(rentalRepo, workContext, matrixAuth, txManager, auditRepo, outboxRepo, evidenceRepo),
      removalService: new RentalEvidenceRemovalService(evidenceRepo, rentalRepo),
      rentalFileHandler: new GetRentalFileHandler(ps, workContextAdmin, matrixAuth, auditRepo, fakeStorage),
    };
  }

  async function createRentalInNotaryEvaluation(vehicleId: string): Promise<{ id: string; version: number }> {
    const id = randomUUID();
    const row = await prisma.rental.create({
      data: {
        id,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId,
        planCode: 'NORMAL',
        status: 'NOTARY_EVALUATION',
        alcoholTestResult: 'FAVORABLE',
        startAt: new Date('2026-12-02T10:00:00Z'),
        expectedEndAt: new Date('2026-12-05T10:00:00Z'),
        createdBy: UID_GERENTE,
        updatedBy: UID_GERENTE,
        version: 3,
      },
    });
    return { id: row.id, version: row.version };
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa Paso 3 IT' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede Paso 3 IT' } });
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Paso 3',
        documentType: 'DNI',
        documentNumber: `P${randomUUID().slice(0, 7)}`,
        status: 'VERDE',
      },
    });
    await prisma.vehicle.createMany({
      data: [
        {
          id: vehicleNormal,
          organizationId: org,
          operatingCompanyId: company,
          plate: `S3N-${vehicleNormal.slice(0, 5)}`,
          brand: 'Nissan',
          model: 'Versa',
          depositMinimum: 500,
          thirdPathEligible: true,
        },
        {
          id: vehicleHilux,
          organizationId: org,
          operatingCompanyId: company,
          plate: `S3H-${vehicleHilux.slice(0, 5)}`,
          brand: 'Toyota',
          model: 'Hilux',
          depositMinimum: 1000,
          thirdPathEligible: false,
        },
      ],
    });
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('NOTARY: sin hoja biométrica rechaza 422 BIOMETRIC_SHEET_REQUIRED; al subir BIOMETRIC_SHEET evalúa, avanza a CONTRACTING y los conteos del paso 4 siguen en 0', async () => {
    const deps = buildDeps();
    const rental = await createRentalInNotaryEvaluation(vehicleNormal);
    const scope = { organizationId: org, operatingCompanyId: company, branchId: branch };

    // 1. Sin hoja biométrica -> 422 BIOMETRIC_SHEET_REQUIRED
    await expect(
      deps.evaluateHandler.execute(
        new EvaluateNotaryCommand(rental.id, UID_GERENTE, company, branch, rental.version, true, false, undefined, 'NOTARY', undefined, undefined, undefined, NOTARY_OPEN_AT),
      ),
    ).rejects.toMatchObject({ code: 'BIOMETRIC_SHEET_REQUIRED', httpStatus: 422 });

    // 2. Pedir URL y registrar BIOMETRIC_SHEET (PDF <= 12 MB) en NOTARY_EVALUATION
    const session = await deps.uploadHandler.execute(
      new RequestEvidenceUploadSessionCommand(rental.id, UID_GERENTE, company, branch, 'PHOTO', 'BIOMETRIC_SHEET', 'application/pdf', 500_000),
    );
    const recorded = await deps.recordHandler.execute(
      new RecordEvidenceCommand(rental.id, UID_GERENTE, company, branch, 'PHOTO', 'BIOMETRIC_SHEET', session.objectUrl),
    );
    expect(recorded.zone).toBe('BIOMETRIC_SHEET');

    // 3. Evaluar en modalidad NOTARY -> avanza a CONTRACTING y persiste identity_mode = 'NOTARY'
    const result = await deps.evaluateHandler.execute(
      new EvaluateNotaryCommand(rental.id, UID_GERENTE, company, branch, rental.version, true, false, undefined, 'NOTARY', undefined, undefined, undefined, NOTARY_OPEN_AT),
    );
    expect(result.rental.status).toBe('CONTRACTING');
    expect(result.evaluation.identityMode).toBe('NOTARY');
    expect(result.rental.notaryEvaluation?.identityMode).toBe('NOTARY');

    // 4. Los conteos del checklist de entrega (paso 4) NO cambian
    const counts = await deps.evidenceRepo.countByType(rental.id, scope);
    expect(counts).toEqual({ photos: 0, videos: 0 });
  });

  it('RENIEC: sin constancia rechaza 422 RENIEC_RECORD_REQUIRED; al subir RENIEC_RECORD evalúa, persiste registro en BD y lo expone en get-rental-file sin afectar conteos del paso 4', async () => {
    const deps = buildDeps();
    const rental = await createRentalInNotaryEvaluation(vehicleNormal);
    const scope = { organizationId: org, operatingCompanyId: company, branchId: branch };

    // 1. Sin constancia -> 422 RENIEC_RECORD_REQUIRED
    await expect(
      deps.evaluateHandler.execute(
        new EvaluateNotaryCommand(rental.id, UID_GERENTE, company, branch, rental.version, false, true, undefined, 'RENIEC', undefined, undefined, undefined, NOTARY_OPEN_AT),
      ),
    ).rejects.toMatchObject({ code: 'RENIEC_RECORD_REQUIRED', httpStatus: 422 });

    // 2. Subir y registrar RENIEC_RECORD (imagen)
    const session = await deps.uploadHandler.execute(
      new RequestEvidenceUploadSessionCommand(rental.id, UID_GERENTE, company, branch, 'PHOTO', 'RENIEC_RECORD', 'image/png', 300_000),
    );
    const recorded = await deps.recordHandler.execute(
      new RecordEvidenceCommand(rental.id, UID_GERENTE, company, branch, 'PHOTO', 'RENIEC_RECORD', session.objectUrl),
    );
    expect(recorded.zone).toBe('RENIEC_RECORD');

    // 3. Evaluar en modalidad RENIEC con campos del registro de Fiorella -> avanza a CONTRACTING
    const result = await deps.evaluateHandler.execute(
      new EvaluateNotaryCommand(
        rental.id,
        UID_GERENTE,
        company,
        branch,
        rental.version,
        false,
        true,
        undefined,
        'RENIEC',
        'José Pariona',
        'FAVORABLE',
        false,
        NOTARY_OPEN_AT,
      ),
    );
    expect(result.rental.status).toBe('CONTRACTING');
    expect(result.rental.notaryEvaluation).toMatchObject({
      identityMode: 'RENIEC',
      reniecVerified: true,
      reniecVerifierName: 'José Pariona',
      reniecResult: 'FAVORABLE',
      backgroundCheckReviewed: false,
    });

    // 4. Verificar que get-rental-file expone los campos nuevos
    const file = await deps.rentalFileHandler.execute(
      new GetRentalFileQuery(rental.id, company, branch, UID_GERENTE),
    );
    expect(file.verifications.reniec).toMatchObject({
      status: 'VERIFIED',
      identityMode: 'RENIEC',
      verifierName: 'José Pariona',
      result: 'FAVORABLE',
      backgroundCheckReviewed: false,
    });
    expect(file.reniecVerification).toMatchObject({
      status: 'VERIFIED',
      identityMode: 'RENIEC',
      verifierName: 'José Pariona',
      result: 'FAVORABLE',
      backgroundCheckReviewed: false,
    });

    // 5. Los conteos del checklist de entrega (paso 4) siguen en 0
    const counts = await deps.evidenceRepo.countByType(rental.id, scope);
    expect(counts).toEqual({ photos: 0, videos: 0 });
  });

  it('RENIEC en vehículo prohibido (Hilux) -> 422 PROHIBITED_VEHICLE_NOTARY_EXEMPTION; borrado de adjunto en paso 3 funciona en NOTARY_EVALUATION', async () => {
    const deps = buildDeps();
    const rental = await createRentalInNotaryEvaluation(vehicleHilux);
    const scope = { organizationId: org, operatingCompanyId: company, branchId: branch };

    const session = await deps.uploadHandler.execute(
      new RequestEvidenceUploadSessionCommand(rental.id, UID_GERENTE, company, branch, 'PHOTO', 'RENIEC_RECORD', 'application/pdf', 200_000),
    );
    const recorded = await deps.recordHandler.execute(
      new RecordEvidenceCommand(rental.id, UID_GERENTE, company, branch, 'PHOTO', 'RENIEC_RECORD', session.objectUrl),
    );

    await expect(
      deps.evaluateHandler.execute(
        new EvaluateNotaryCommand(rental.id, UID_GERENTE, company, branch, rental.version, false, true, undefined, 'RENIEC', undefined, undefined, undefined, NOTARY_OPEN_AT),
      ),
    ).rejects.toMatchObject({ code: 'PROHIBITED_VEHICLE_NOTARY_EXEMPTION', httpStatus: 422 });

    // Corregir borrando el archivo equivocado mientras sigue en NOTARY_EVALUATION
    await expect(deps.removalService.remove(rental.id, recorded.id, scope)).resolves.toBeUndefined();
    const remaining = await deps.evidenceRepo.list(rental.id, scope);
    expect(remaining).toHaveLength(0);
  });
});
