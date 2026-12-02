import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { UserActorNameResolverService } from '../../src/modules/audit/application/services/user-actor-name-resolver.service';
import { GetRentalFileHandler } from '../../src/modules/rentals/application/queries/get-rental-file.handler';
import { GetRentalFileQuery } from '../../src/modules/rentals/application/queries/get-rental-file.query';
import { VehiclePhotoStoragePort } from '../../src/modules/fleet/application/ports/vehicle-photo-storage.port';

/**
 * API-1 / A3 (2-dic-2026) — Prueba de integración en PostgreSQL real (`kairos_verify`):
 * Escenario tipo ALQ-B9FA63A2 (Kia Rio QA):
 * - correlativo CASA-000001 ya expuesto desde T1,
 * - nombres legibles resueltos por empresa (createdByName, verifiedByName, reniecVerifiedByName, alcoholTestedByName),
 * - fecha y evaluador de alcohol y verificación del alquiler desde auditoría,
 * - cobro del alquiler en efectivo con voucher desde `rental_payments` (sin marcar "No aplica"),
 * - modalidad RENIEC -> `notaryBiometricStatus: 'NOT_APPLICABLE'`,
 * - conteos separados: `checklistPhotoCount`, `checklistVideoCount`, `otherEvidenceCount`.
 */
describe('API-1 / A3: Expediente GET /rentals/:id/file completo y legible (Postgres real)', () => {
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
  const voucherDocId = randomUUID();
  const UID_OPERADOR = `uid-a3-op-${randomUUID().slice(0, 8)}`;
  const UID_GERENTE = `uid-a3-ger-${randomUUID().slice(0, 8)}`;

  let roleIds: Map<string, string>;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Casa QA' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Casa Principal' } });

    await prisma.employee.createMany({
      data: [
        {
          id: randomUUID(),
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          firebaseUid: UID_OPERADOR,
          fullName: 'Fiorella Operadora',
          email: 'fiorella@casaqa.com',
          documentType: 'DNI',
          documentNumber: `OP${randomUUID().slice(0, 6)}`,
          hireDate: new Date('2025-01-01T00:00:00Z'),
          areaId: 'area-ops',
          areaName: 'Operaciones',
          jobTitle: 'Asesor Front Office',
          status: 'PLANILLA',
        },
        {
          id: randomUUID(),
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          firebaseUid: UID_GERENTE,
          fullName: 'Russbel Gerente',
          email: 'russbel@casaqa.com',
          documentType: 'DNI',
          documentNumber: `GR${randomUUID().slice(0, 6)}`,
          hireDate: new Date('2025-01-01T00:00:00Z'),
          areaId: 'area-ger',
          areaName: 'Gerencia',
          jobTitle: 'Gerente General',
          status: 'PLANILLA',
        },
      ],
    });

    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Kia Rio QA',
        documentType: 'DNI',
        documentNumber: `A3${randomUUID().slice(0, 6)}`,
        status: 'VERDE',
        nationality: 'PERUANO',
      },
    });
    await prisma.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `A3-${vehicle.slice(0, 5).toUpperCase()}`,
        brand: 'Kia',
        model: 'Rio',
        dailyRate: 150,
        rateNormal: 150,
        depositMinimum: 500,
      },
    });

    const startAt = new Date('2026-12-01T15:00:00.000Z');
    const expectedEndAt = new Date('2026-12-03T15:00:00.000Z');
    const printedAt = new Date('2026-12-01T15:20:00.000Z');
    const paidAt = new Date('2026-12-01T15:18:00.000Z');
    const validatedAt = new Date('2026-12-01T15:05:00.000Z');
    const alcoholAt = new Date('2026-12-01T15:07:00.000Z');
    const reniecAt = new Date('2026-12-01T15:12:00.000Z');

    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId: vehicle,
        planCode: 'NORMAL',
        status: 'ACTIVE',
        alcoholTestResult: 'FAVORABLE',
        startAt,
        expectedEndAt,
        createdBy: UID_OPERADOR,
        updatedBy: UID_OPERADOR,
      },
    });

    await prisma.notaryEvaluation.create({
      data: {
        rentalId,
        policyVersion: 1,
        result: 'THIRD_PATH_ELIGIBLE',
        reason: 'Verificación RENIEC',
        approvedBy: UID_GERENTE,
        justification: 'Aprobado con verificación RENIEC',
        identityMode: 'RENIEC',
        biometricVerified: false,
        reniecVerified: true,
        reniecVerifiedAt: reniecAt,
        reniecVerifiedBy: UID_GERENTE,
        reniecVerifierName: 'José Pariona',
        reniecResult: 'FAVORABLE',
        backgroundCheckReviewed: false,
        evaluatedAt: reniecAt,
      },
    });

    await prisma.rentalContract.create({
      data: {
        rentalId,
        contractVariant: 'PERSONAL',
        status: 'SIGNED',
        documentRef: 'CONTRATO-CASA-000001',
        signedAt: paidAt,
        fingerprintTaken: true,
        depositRequired: true,
        correlativeNumber: 'CASA-000001',
        sequenceNumber: 1,
        printCount: 1,
        printedAt,
        printedBy: UID_OPERADOR,
        isVoided: false,
      },
    });

    await prisma.rentalDocument.create({
      data: {
        id: voucherDocId,
        rentalId,
        documentType: 'PAYMENT_VOUCHER',
        objectUrl: `https://storage.googleapis.com/kairos-test/vouchers/${rentalId}/rent-cash.jpg`,
      },
    });

    await prisma.rentalPayment.create({
      data: {
        rentalId,
        amount: 300.0,
        currency: 'PEN',
        method: 'EFECTIVO',
        voucherDocumentId: voucherDocId,
        status: 'PAID',
        registeredBy: UID_OPERADOR,
        registeredAt: paidAt,
      },
    });

    await prisma.rentalEvidence.createMany({
      data: [
        ...Array.from({ length: 3 }, (_, i) => ({
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'PHOTO' as const,
          zone: 'FRONTAL',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/photo-${i}.jpg`,
          uploadedBy: UID_OPERADOR,
        })),
        {
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'VIDEO' as const,
          zone: 'INTERIOR',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/video-1.mp4`,
          durationSeconds: 315,
          uploadedBy: UID_OPERADOR,
        },
        {
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'PHOTO' as const,
          zone: 'ALCOHOL_TEST',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/alc.jpg`,
          uploadedBy: UID_OPERADOR,
          uploadedAt: alcoholAt,
        },
        {
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'PHOTO' as const,
          zone: 'RENIEC_RECORD',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/reniec.pdf`,
          uploadedBy: UID_GERENTE,
        },
        {
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'PHOTO' as const,
          zone: 'MTC',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/mtc.pdf`,
          uploadedBy: UID_OPERADOR,
        },
        {
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'PHOTO' as const,
          zone: 'FUEL_LEVEL',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/fuel.jpg`,
          uploadedBy: UID_OPERADOR,
        },
        {
          organizationId: org,
          operatingCompanyId: company,
          rentalId,
          type: 'PHOTO' as const,
          zone: 'ODOMETER',
          objectUrl: `https://storage.googleapis.com/kairos-test/rental-evidence/${rentalId}/odo.jpg`,
          uploadedBy: UID_OPERADOR,
        },
      ],
    });

    await prisma.auditEvent.createMany({
      data: [
        {
          organizationId: org,
          actorUserId: UID_OPERADOR,
          entityType: 'rental',
          entityId: rentalId,
          action: 'DOCUMENTS_VALIDATED',
          createdAt: validatedAt,
        },
        {
          organizationId: org,
          actorUserId: UID_OPERADOR,
          entityType: 'rental',
          entityId: rentalId,
          action: 'ALCOHOL_TEST_PASSED',
          createdAt: alcoholAt,
        },
      ],
    });
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('devuelve correlativo CASA-000001, nombres legibles, alcohol, verificador, rentPayment real, biometría NOT_APPLICABLE y conteos separados', async () => {
    const workContext = {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get('PLATFORM_ADMIN')!,
        roleKey: 'PLATFORM_ADMIN',
        roleName: 'Admin',
      }),
    } as unknown as WorkContextAuthorizationService;
    const matrixAuth = new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps));
    const auditRepo = new PrismaAuditEventRepository(ps);
    const nameResolver = new UserActorNameResolverService(ps);
    const photoStorage: VehiclePhotoStoragePort = {
      generateSignedUploadUrl: jest.fn(),
      generateSignedReadUrl: async (url) => `${url}?signed=1`,
    };

    const handler = new GetRentalFileHandler(ps, workContext, matrixAuth, auditRepo, photoStorage, nameResolver);
    const file = await handler.execute(new GetRentalFileQuery(rentalId, company, branch, UID_GERENTE));

    // Correlativo de T1 intacto
    expect(file.contractNumber).toBe('CASA-000001');
    expect(file.contractStatus).toBe('ISSUED');

    // Nombres legibles en vez de UIDs crudos
    expect(file.createdBy).toBe(UID_OPERADOR);
    expect(file.createdByName).toBe('Fiorella Operadora');
    expect(file.verifiedById).toBe(UID_OPERADOR);
    expect(file.verifiedByName).toBe('Fiorella Operadora');
    expect(file.verifiedAt).toBe('2026-12-01T15:05:00.000Z');
    expect(file.reniecVerifiedById).toBe(UID_GERENTE);
    expect(file.reniecVerifiedByName).toBe('Russbel Gerente');
    expect(file.verifications.reniec.verifiedByName).toBe('Russbel Gerente');
    expect(file.verifications.reniec.documentUrl).toContain('reniec.pdf?signed=1');

    // Alcohol
    expect(file.alcoholTestedAt).toBe('2026-12-01T15:07:00.000Z');
    expect(file.alcoholTestedById).toBe(UID_OPERADOR);
    expect(file.alcoholTestedByName).toBe('Fiorella Operadora');
    expect(file.verifications.alcoholTest).toMatchObject({
      performed: true,
      result: 'FAVORABLE',
      testedAt: '2026-12-01T15:07:00.000Z',
      testedByName: 'Fiorella Operadora',
    });

    // Biometría notarial = NOT_APPLICABLE porque la modalidad fue RENIEC
    expect(file.notaryBiometricStatus).toBe('NOT_APPLICABLE');
    expect(file.verifications.notaryBiometric.status).toBe('NOT_APPLICABLE');

    // Pago del alquiler real desde rental_payments (NO "No aplica")
    expect(file.rentPayment).toMatchObject({
      amount: 300,
      currency: 'PEN',
      method: 'EFECTIVO',
      voucherEvidenceId: voucherDocId,
    });
    expect(file.rentPayment?.voucherUrl).toContain('rent-cash.jpg?signed=1');
    expect(file.payments.rental).toMatchObject({
      amount: 300,
      paymentMethod: 'EFECTIVO',
    });
    const rentComp = file.completeness.items.find((i) => i.key === 'RENTAL_PAYMENT_VOUCHER');
    expect(rentComp?.status).toBe('PRESENT');

    // Conteos separados de evidencias
    expect(file.checklistPhotoCount).toBe(3);
    expect(file.checklistVideoCount).toBe(1);
    expect(file.otherEvidenceCount).toEqual({
      ALCOHOL_TEST: 1,
      RENIEC_RECORD: 1,
      MTC: 1,
      FUEL_LEVEL: 1,
      ODOMETER: 1,
    });
  });
});
