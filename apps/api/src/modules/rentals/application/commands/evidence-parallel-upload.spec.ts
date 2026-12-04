import { PrismaRentalEvidenceRepository } from '../../infrastructure/persistence/prisma-rental-evidence.repository';
import { RequestEvidenceUploadSessionHandler } from './request-evidence-upload-session.handler';
import { RequestEvidenceUploadSessionCommand } from './request-evidence-upload-session.command';
import { RecordEvidenceHandler } from './record-evidence.handler';
import { RecordEvidenceCommand } from './record-evidence.command';
import { PrismaReturnEvidencePersistence } from '../../../returns/infrastructure/persistence/prisma-return-evidence.persistence';
import { RequestReturnEvidenceUploadSessionHandler } from '../../../returns/application/commands/request-return-evidence-upload-session.handler';
import { RequestReturnEvidenceUploadSessionCommand } from '../../../returns/application/commands/request-return-evidence-upload-session.command';
import { RecordReturnEvidenceHandler } from '../../../returns/application/commands/record-return-evidence.handler';
import { RecordReturnEvidenceCommand } from '../../../returns/application/commands/record-return-evidence.command';
import { testRole } from '../../../users/testing/role-fixtures';
import { buildDeps as buildReturnDeps, buildReturnRecord } from '../../../returns/testing/return-test-fixtures';

/**
 * Mutex async que emula fielmente el bloqueo de fila `SELECT id FROM "..." WHERE id = $1 FOR UPDATE`
 * de PostgreSQL dentro de `prisma.$transaction`.
 */
function createRowLockMutex() {
  let tail: Promise<void> = Promise.resolve();
  return async function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = tail;
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

describe('R6: Subidas en paralelo cerca del tope (34 + 3 simultáneas), idempotencia y videos', () => {
  const ORG = 'org-r6-qa';
  const COMP = 'comp-r6-qa';
  const BRANCH = 'branch-r6-qa';
  const RENTAL_ID = 'rent-r6-qa';
  const RETURN_ID = 'ret-r6-qa';
  const UID = 'uid-r6-qa';

  function buildRentalParallelHarness(initialPhotos: number) {
    const rows: Array<{
      id: string;
      organizationId: string;
      operatingCompanyId: string;
      rentalId: string;
      type: string;
      zone: string;
      objectUrl: string;
      videoTag: string | null;
      durationSeconds: number | null;
      uploadedBy: string;
      uploadedAt: Date;
    }> = Array.from({ length: initialPhotos }, (_, i) => ({
      id: `init-p-${i}`,
      organizationId: ORG,
      operatingCompanyId: COMP,
      rentalId: RENTAL_ID,
      type: 'PHOTO',
      zone: 'FRONTAL',
      objectUrl: `https://storage.googleapis.com/bucket/rental-evidence/${COMP}/${RENTAL_ID}/photo/frontal/init-${i}.jpg`,
      videoTag: null,
      durationSeconds: null,
      uploadedBy: UID,
      uploadedAt: new Date(),
    }));

    const withLock = createRowLockMutex();
    let idCounter = initialPhotos;

    const rentalEvidenceDelegate = {
      create: jest.fn().mockImplementation(async ({ data }) => {
        idCounter += 1;
        const row = {
          id: `ev-${idCounter}`,
          ...data,
          uploadedAt: new Date(),
        };
        rows.push(row);
        return row;
      }),
      findFirst: jest.fn().mockImplementation(async ({ where }) => {
        return (
          rows.find(
            (r) =>
              r.rentalId === where.rentalId &&
              r.objectUrl === where.objectUrl &&
              r.organizationId === where.organizationId &&
              r.operatingCompanyId === where.operatingCompanyId,
          ) ?? null
        );
      }),
      count: jest.fn().mockImplementation(async ({ where }) => {
        const excluded: string[] = where.zone?.notIn ?? [];
        return rows.filter(
          (r) =>
            r.rentalId === where.rentalId &&
            r.organizationId === where.organizationId &&
            r.operatingCompanyId === where.operatingCompanyId &&
            r.type === where.type &&
            !excluded.includes(r.zone),
        ).length;
      }),
    };

    const prismaMock = {
      rentalEvidence: rentalEvidenceDelegate,
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        withLock(async () => {
          const tx = {
            $executeRaw: jest.fn().mockResolvedValue(1),
            rentalEvidence: rentalEvidenceDelegate,
          };
          return cb(tx);
        }),
      ),
    } as any;

    const evidenceRepo = new PrismaRentalEvidenceRepository(prismaMock);
    const rentalsPort = {
      findById: jest.fn().mockResolvedValue({ id: RENTAL_ID, status: 'PENDING_DELIVERY', vehicleId: 'veh-qa' }),
    } as any;
    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: ORG,
        companyId: COMP,
        branchId: BRANCH,
        ...testRole('FRONT_OFFICE'),
      }),
    } as any;
    const matrixAuth = { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any;
    let urlSeq = 0;
    const storage = {
      generateSignedUploadUrl: jest.fn().mockImplementation(async ({ zone, type }) => {
        urlSeq += 1;
        return {
          uploadUrl: `https://signed.example/upload/${urlSeq}`,
          objectUrl: `https://storage.googleapis.com/bucket/rental-evidence/${COMP}/${RENTAL_ID}/${type.toLowerCase()}/${zone.toLowerCase()}/parallel-${urlSeq}.jpg`,
        };
      }),
    } as any;

    const uploadHandler = new RequestEvidenceUploadSessionHandler(
      storage,
      rentalsPort,
      workContext,
      matrixAuth,
      evidenceRepo,
    );
    const recordHandler = new RecordEvidenceHandler(
      evidenceRepo,
      rentalsPort,
      workContext,
      matrixAuth,
      [0, 0],
    );

    return { rows, uploadHandler, recordHandler, rentalsPort };
  }

  it('Entrega: con 34 fotos existentes y 3 subidas simultáneas (sesión + registro), exactamente 1 pasa y 2 reciben 422 CHECKLIST_PHOTO_LIMIT_EXCEEDED sin duplicados ni superar 35', async () => {
    const { rows, uploadHandler, recordHandler } = buildRentalParallelHarness(34);

    // 3 sesiones de subida pedidas en paralelo con 34 fotos existentes
    const sessions = await Promise.all([
      uploadHandler.execute(new RequestEvidenceUploadSessionCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', 'FRONTAL', 'image/jpeg', 500_000)),
      uploadHandler.execute(new RequestEvidenceUploadSessionCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', 'INTERIOR', 'image/jpeg', 500_000)),
      uploadHandler.execute(new RequestEvidenceUploadSessionCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', 'POSTERIOR', 'image/jpeg', 500_000)),
    ]);
    expect(new Set(sessions.map((s) => s.objectUrl)).size).toBe(3);

    // 3 registros simultáneos contra recordWithinChecklistLimits (FOR UPDATE)
    const outcomes = await Promise.allSettled([
      recordHandler.execute(new RecordEvidenceCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', 'FRONTAL', sessions[0].objectUrl)),
      recordHandler.execute(new RecordEvidenceCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', 'INTERIOR', sessions[1].objectUrl)),
      recordHandler.execute(new RecordEvidenceCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', 'POSTERIOR', sessions[2].objectUrl)),
    ]);

    const fulfilled = outcomes.filter((o): o is PromiseFulfilledResult<any> => o.status === 'fulfilled');
    const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const r of rejected) {
      expect(r.reason).toMatchObject({ httpStatus: 422, code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED' });
    }
    expect(rows).toHaveLength(35);
    expect(new Set(rows.map((r) => r.objectUrl)).size).toBe(35);

    // Idempotencia: reintentar el objectUrl ganador (incluso con 35/35) devuelve la misma fila sin duplicar
    const retryWinner = await recordHandler.execute(
      new RecordEvidenceCommand(RENTAL_ID, UID, COMP, BRANCH, 'PHOTO', fulfilled[0].value.zone, fulfilled[0].value.objectUrl),
    );
    expect(retryWinner.id).toBe(fulfilled[0].value.id);
    expect(rows).toHaveLength(35);
  });

  it('Devolución: con 34 fotos existentes y 3 subidas simultáneas, exactamente 1 pasa y 2 reciben 422 CHECKLIST_PHOTO_LIMIT_EXCEEDED', async () => {
    const rows: Array<any> = Array.from({ length: 34 }, (_, i) => ({
      id: `ret-init-${i}`,
      organizationId: ORG,
      operatingCompanyId: COMP,
      returnId: RETURN_ID,
      type: 'PHOTO',
      zone: 'FRONTAL',
      objectUrl: `https://storage.googleapis.com/bucket/companies/${COMP}/returns/${RETURN_ID}/init-${i}.jpg`,
      durationSeconds: null,
      uploadedBy: UID,
      uploadedAt: new Date(),
    }));

    const withLock = createRowLockMutex();
    let seq = 34;
    const delegate = {
      create: jest.fn().mockImplementation(async ({ data }) => {
        seq += 1;
        const row = { id: `ret-ev-${seq}`, ...data, uploadedAt: new Date() };
        rows.push(row);
        return row;
      }),
      findFirst: jest.fn().mockImplementation(async ({ where }) =>
        rows.find((r) => r.returnId === where.returnId && r.objectUrl === where.objectUrl) ?? null,
      ),
      count: jest.fn().mockImplementation(async ({ where }) => {
        const excluded: string[] = where.zone?.notIn ?? [];
        return rows.filter((r) => r.returnId === where.returnId && r.type === where.type && !excluded.includes(r.zone)).length;
      }),
    };
    const prismaMock = {
      returnEvidence: delegate,
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        withLock(async () => cb({ $executeRaw: jest.fn().mockResolvedValue(1), returnEvidence: delegate })),
      ),
    } as any;

    const persistence = new PrismaReturnEvidencePersistence(prismaMock);
    const deps = buildReturnDeps({ role: 'CAMPO' });
    jest.spyOn(deps.access, 'authorize').mockResolvedValue({
      context: { organizationId: ORG, companyId: COMP, branchId: BRANCH, roleId: 'role-campo' },
      scope: { organizationId: ORG, operatingCompanyId: COMP, branchId: BRANCH },
    } as any);
    deps.returns.findById.mockResolvedValue(buildReturnRecord({ id: RETURN_ID, status: 'INSPECCION' }));
    deps.returns.countEvidenceByType.mockImplementation((retId, scope) => persistence.countByType(retId, scope));
    (deps.returns as any).addEvidenceWithinChecklistLimits = (input: any, scope: any, limits: any) =>
      persistence.addWithinChecklistLimits(input, scope, limits);

    let urlSeq = 0;
    const storage = {
      generateSignedUploadUrl: jest.fn().mockImplementation(async ({ zone }) => {
        urlSeq += 1;
        return {
          uploadUrl: `https://signed.example/ret-upload/${urlSeq}`,
          objectUrl: `https://storage.googleapis.com/bucket/companies/${COMP}/returns/${RETURN_ID}/photo_${zone.toLowerCase()}_${urlSeq}.jpg`,
          expiresAt: new Date('2026-12-03T18:00:00Z'),
        };
      }),
      signReadUrl: jest.fn(),
    } as any;

    const uploadHandler = new RequestReturnEvidenceUploadSessionHandler(deps.access, deps.returns, storage);
    const recordHandler = new RecordReturnEvidenceHandler(deps.access, deps.returns, [0, 0]);

    const sessions = await Promise.all([
      uploadHandler.execute(new RequestReturnEvidenceUploadSessionCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', 'FRONTAL', 'image/jpeg', 400_000)),
      uploadHandler.execute(new RequestReturnEvidenceUploadSessionCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', 'INTERIOR', 'image/jpeg', 400_000)),
      uploadHandler.execute(new RequestReturnEvidenceUploadSessionCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', 'POSTERIOR', 'image/jpeg', 400_000)),
    ]);

    const outcomes = await Promise.allSettled([
      recordHandler.execute(new RecordReturnEvidenceCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', 'FRONTAL', sessions[0].objectUrl)),
      recordHandler.execute(new RecordReturnEvidenceCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', 'INTERIOR', sessions[1].objectUrl)),
      recordHandler.execute(new RecordReturnEvidenceCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', 'POSTERIOR', sessions[2].objectUrl)),
    ]);

    const fulfilled = outcomes.filter((o): o is PromiseFulfilledResult<any> => o.status === 'fulfilled');
    const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const r of rejected) {
      expect(r.reason).toMatchObject({ httpStatus: 422, code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED' });
    }
    expect(rows).toHaveLength(35);

    // Reintento idempotente del mismo objectUrl no duplica fila
    const retried = await recordHandler.execute(
      new RecordReturnEvidenceCommand(RETURN_ID, UID, COMP, BRANCH, 'PHOTO', fulfilled[0].value.zone, fulfilled[0].value.objectUrl),
    );
    expect(retried.id).toBe(fulfilled[0].value.id);
    expect(rows).toHaveLength(35);
  });

  it('Videos: persiste durationSeconds, rechaza checklist < 300 s con EVIDENCE_VIDEO_TOO_SHORT y exime ALCOHOL_TEST', async () => {
    const { rows, recordHandler, rentalsPort } = buildRentalParallelHarness(0);

    // Checklist < 300 s -> 422 EVIDENCE_VIDEO_TOO_SHORT
    await expect(
      recordHandler.execute(
        new RecordEvidenceCommand(
          RENTAL_ID,
          UID,
          COMP,
          BRANCH,
          'VIDEO',
          'INTERIOR',
          `https://storage.googleapis.com/bucket/rental-evidence/${COMP}/${RENTAL_ID}/video/interior/short.mp4`,
          undefined,
          299,
        ),
      ),
    ).rejects.toMatchObject({ httpStatus: 422, code: 'EVIDENCE_VIDEO_TOO_SHORT' });

    // Checklist >= 300 s -> persiste durationSeconds = 315
    const savedChecklistVideo = await recordHandler.execute(
      new RecordEvidenceCommand(
        RENTAL_ID,
        UID,
        COMP,
        BRANCH,
        'VIDEO',
        'INTERIOR',
        `https://storage.googleapis.com/bucket/rental-evidence/${COMP}/${RENTAL_ID}/video/interior/ok.mp4`,
        undefined,
        315,
      ),
    );
    expect(savedChecklistVideo.durationSeconds).toBe(315);

    // ALCOHOL_TEST en VALIDATION con 25 s -> exento y persiste durationSeconds = 25
    rentalsPort.findById.mockResolvedValueOnce({ id: RENTAL_ID, status: 'VALIDATION', vehicleId: 'veh-qa' });
    const savedAlcoholVideo = await recordHandler.execute(
      new RecordEvidenceCommand(
        RENTAL_ID,
        UID,
        COMP,
        BRANCH,
        'VIDEO',
        'ALCOHOL_TEST',
        `https://storage.googleapis.com/bucket/rental-evidence/${COMP}/${RENTAL_ID}/video/alcohol/ok.mp4`,
        undefined,
        25,
      ),
    );
    expect(savedAlcoholVideo.durationSeconds).toBe(25);
    expect(rows.filter((r) => r.type === 'VIDEO')).toHaveLength(2);
  });
});
