import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { ArgumentsHost, HttpException } from '@nestjs/common';
import { DomainExceptionFilter } from './domain-exception.filter';
import { DomainError } from '../domain/domain-errors';
import { CompleteDeliveryHandler } from '../../modules/rentals/application/commands/complete-delivery.handler';
import { CompleteDeliveryCommand } from '../../modules/rentals/application/commands/complete-delivery.command';
import { RecordReturnEvidenceHandler } from '../../modules/returns/application/commands/record-return-evidence.handler';
import { RecordReturnEvidenceCommand } from '../../modules/returns/application/commands/record-return-evidence.command';
import { RecordVehicleOperationalFormatHandler } from '../../modules/fleet/application/commands/record-vehicle-operational-format.handler';
import { testRole } from '../../modules/users/testing/role-fixtures';
import { buildDeps as buildReturnDeps, buildReturnRecord } from '../../modules/returns/testing/return-test-fixtures';
import { BRANCH, COMPANY, buildFleetAccessService } from '../../modules/fleet/testing/fleet-test-fixtures';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OPENAPI_DIR = path.resolve(__dirname, '../../../../../packages/contracts/openapi');

function serializeError(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof DomainError) {
    let status = 0;
    let body: Record<string, unknown> = {};
    const filter = new DomainExceptionFilter();
    const res = {
      status: (code: number) => {
        status = code;
        return {
          json: (payload: Record<string, unknown>) => {
            body = payload;
          },
        };
      },
    };
    const host = {
      switchToHttp: () => ({ getResponse: () => res }),
    } as unknown as ArgumentsHost;
    filter.catch(err, host);
    return { status, body };
  }
  if (err instanceof HttpException) {
    const resp = err.getResponse();
    return {
      status: err.getStatus(),
      body: typeof resp === 'object' && resp !== null ? (resp as Record<string, unknown>) : { detail: String(resp) },
    };
  }
  throw err;
}

function assertCleanSpanishError(
  payload: Record<string, unknown>,
  expected: { code: string; retryable: boolean },
) {
  expect(payload.code).toBe(expected.code);
  expect(typeof payload.detail).toBe('string');
  expect((payload.detail as string).trim().length).toBeGreaterThan(10);
  expect(payload.retryable).toBe(expected.retryable);
  const serialized = JSON.stringify(payload);
  expect(serialized).not.toContain('gs://');
  expect(serialized).not.toContain('kairos-privado');
  expect(serialized).not.toContain('stack');
  expect(serialized).not.toMatch(/at Object\./);
}

describe('R7: Contrato estándar de errores { code, detail, retryable } en Entrega, Devolución, Flota y OpenAPI', () => {
  it('Entrega (rentals): 422 real CONTRACT_NUMBER_REQUIRED con { code, detail, retryable: false }', async () => {
    const handler = new CompleteDeliveryHandler(
      {
        findById: jest.fn().mockResolvedValue({
          id: 'rent-r7-qa',
          organizationId: 'org-qa',
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          status: 'PENDING_DELIVERY',
          alcoholTestResult: 'FAVORABLE',
          vehicleId: 'veh-qa',
          expectedEndAt: new Date('2026-12-06T12:00:00Z'),
          contract: {
            id: 'cont-r7-qa',
            correlativeNumber: 'LIMA-000009',
            sequenceNumber: 9,
            isVoided: true,
            depositRequired: false,
          },
          deposit: null,
        }),
        completeDelivery: jest.fn(),
      } as any,
      { updateStatus: jest.fn() } as any,
      {
        authorize: jest.fn().mockResolvedValue({
          organizationId: 'org-qa',
          companyId: COMPANY,
          branchId: BRANCH,
          ...testRole('FRONT_OFFICE'),
        }),
      } as any,
      { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
      { run: (fn: any) => fn({}) } as any,
      { recordRentalEvent: jest.fn() } as any,
      { publish: jest.fn() } as any,
      { countByType: jest.fn().mockResolvedValue({ photos: 35, videos: 3 }) } as any,
      { assertVehicleAvailable: jest.fn(), resolveWindow: jest.fn() } as any,
      { now: () => new Date('2026-12-03T12:00:00Z') } as any,
    );

    const err = await handler
      .execute(new CompleteDeliveryCommand('rent-r7-qa', 'uid-secret-firebase-123456', COMPANY, BRANCH, 1, 35, 3))
      .catch((e: unknown) => e);
    const { status, body } = serializeError(err);

    expect(status).toBe(422);
    assertCleanSpanishError(body, { code: 'CONTRACT_NUMBER_REQUIRED', retryable: false });
    expect(JSON.stringify(body)).not.toContain('uid-secret-firebase-123456');
  });

  it('Devolución (returns): 422 real CHECKLIST_PHOTO_LIMIT_EXCEEDED serializado por DomainExceptionFilter con { code, detail, retryable: false }', async () => {
    const deps = buildReturnDeps({ role: 'CAMPO' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord({ id: 'ret-r7-qa', status: 'INSPECCION' }));
    deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 0 });

    const handler = new RecordReturnEvidenceHandler(deps.access, deps.returns, [0, 0]);
    const err = await handler
      .execute(
        new RecordReturnEvidenceCommand(
          'ret-r7-qa',
          'uid-secret-firebase-123456',
          'comp-1',
          'branch-1',
          'PHOTO',
          'INTERIOR',
          'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-r7-qa/p36.jpg',
        ),
      )
      .catch((e: unknown) => e);
    const { status, body } = serializeError(err);

    expect(status).toBe(422);
    assertCleanSpanishError(body, { code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED', retryable: false });
    expect(JSON.stringify(body)).not.toContain('uid-secret-firebase-123456');
  });

  it('Flota (fleet): 422 real CHECKLIST_ITEM_OBSERVATION_REQUIRED con { code, detail, retryable: false }', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-r7-qa', plate: 'QA-777', branchId: BRANCH }),
      },
    } as any;
    const handler = new RecordVehicleOperationalFormatHandler(
      access,
      prisma,
      { now: () => new Date('2026-12-03T12:00:00Z') },
      [0, 0],
    );

    const err = await handler
      .execute({
        firebaseUid: 'uid-secret-firebase-123456',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-r7-qa',
        formatType: 'FORMATO_02_FIV',
        performedBy: 'Inspector QA',
        data: { fiv_puertas_capo_cajuela: 'M' },
      })
      .catch((e: unknown) => e);
    const { status, body } = serializeError(err);

    expect(status).toBe(422);
    assertCleanSpanishError(body, { code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED', retryable: false });
    expect(JSON.stringify(body)).not.toContain('uid-secret-firebase-123456');
  });

  it('OpenAPI YAMLs (rentals, returns, fleet) documentan todos los códigos nuevos y el campo retryable', () => {
    const rentalsYaml = fs.readFileSync(path.join(OPENAPI_DIR, 'rentals.yaml'), 'utf8');
    const returnsYaml = fs.readFileSync(path.join(OPENAPI_DIR, 'returns.yaml'), 'utf8');
    const fleetYaml = fs.readFileSync(path.join(OPENAPI_DIR, 'fleet.yaml'), 'utf8');

    const combined = `${rentalsYaml}\n${returnsYaml}\n${fleetYaml}`;
    for (const code of [
      'CONTRACT_NUMBER_REQUIRED',
      'EVIDENCE_FILE_TOO_LARGE',
      'EVIDENCE_INVALID_CONTENT_TYPE',
      'INVALID_EVIDENCE_OBJECT_URL',
      'EVIDENCE_STORAGE_TRANSIENT_ERROR',
      'EVIDENCE_RECORD_TRANSIENT_ERROR',
      'OPERATIONAL_FORMAT_TRANSIENT_ERROR',
      'IDEMPOTENCY_KEY_IN_PROGRESS',
    ]) {
      expect(combined).toContain(code);
    }
    expect(rentalsYaml).toContain('retryable:');
    expect(returnsYaml).toContain('retryable:');
    expect(fleetYaml).toContain('retryable:');
  });
});
