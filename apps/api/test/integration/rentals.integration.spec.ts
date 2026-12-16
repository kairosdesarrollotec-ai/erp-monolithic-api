import { randomUUID } from 'crypto';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { PrismaFleetVehicleRepository } from '../../src/modules/fleet/infrastructure/persistence/prisma-fleet-vehicle.repository';
import { PrismaRentalEvidenceRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-evidence.repository';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { RentalCreationGuard } from '../../src/modules/rentals/application/services/rental-creation.guard';
import { SystemClock } from '../../src/common/application/ports/clock.port';
import { CreateRentalHandler } from '../../src/modules/rentals/application/commands/create-rental.handler';
import { CreateRentalCommand } from '../../src/modules/rentals/application/commands/create-rental.command';
import { ValidateDocumentsHandler } from '../../src/modules/rentals/application/commands/validate-documents.handler';
import { ValidateDocumentsCommand } from '../../src/modules/rentals/application/commands/validate-documents.command';
import { RegisterAlcoholTestHandler } from '../../src/modules/rentals/application/commands/register-alcohol-test.handler';
import { RegisterAlcoholTestCommand } from '../../src/modules/rentals/application/commands/register-alcohol-test.command';
import { EvaluateNotaryHandler } from '../../src/modules/rentals/application/commands/evaluate-notary.handler';
import { EvaluateNotaryCommand } from '../../src/modules/rentals/application/commands/evaluate-notary.command';
import { ApproveNotaryExceptionHandler } from '../../src/modules/rentals/application/commands/approve-notary-exception.handler';
import { ApproveNotaryExceptionCommand } from '../../src/modules/rentals/application/commands/approve-notary-exception.command';
import { FormalizeContractHandler } from '../../src/modules/rentals/application/commands/formalize-contract.handler';
import { FormalizeContractCommand } from '../../src/modules/rentals/application/commands/formalize-contract.command';
import { PrismaTemplateRepository } from '../../src/modules/templates/infrastructure/persistence/prisma-template.repository';
import { ContractTemplateResolver } from '../../src/modules/rentals/application/services/contract-template-resolver';
import { CompleteDeliveryHandler } from '../../src/modules/rentals/application/commands/complete-delivery.handler';
import { CompleteDeliveryCommand } from '../../src/modules/rentals/application/commands/complete-delivery.command';
import { PrintRentalContractHandler } from '../../src/modules/rentals/application/commands/print-rental-contract.handler';
import { PrintRentalContractCommand } from '../../src/modules/rentals/application/commands/print-rental-contract.command';
import { GetRentalHandler } from '../../src/modules/rentals/application/queries/get-rental.handler';
import { GetRentalQuery } from '../../src/modules/rentals/application/queries/get-rental.query';
import { VehicleOperationalAvailabilityService } from '../../src/modules/fleet/application/services/vehicle-operational-availability.service';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

/**
 * Ciclo de vida completo del alquiler sobre PostgreSQL real.
 * DRAFT → VALIDATION → NOTARY_EVALUATION → CONTRACTING → PENDING_DELIVERY → ACTIVE
 * Cubre BR-CON-004, BR-ALQ-003/004/005, BR-DOC-002/003, BR-INS-003/004.
 */
// El horario de notaría se evalúa con la hora de asistencia: se fija un martes 10:00 (Lima), dentro del horario,
// para que estas pruebas no dependan de la hora en que corra el CI (después de las 19:00 la matriz exige doble garantía).
const NOTARY_OPEN_AT = new Date('2026-12-15T15:00:00Z');

describe('Rentals — ciclo de vida completo (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;
  const org = randomUUID();
  /** key de rol de sistema -> role_id sembrado para `org` (roles dinamicos). */
  let roleIds: Map<string, string>;
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const vehicle = randomUUID();

  const UID = 'uid-it-rental';

  function buildPrismaService(): PrismaService {
    return prisma as unknown as PrismaService;
  }

  function buildRentalRepository(): PrismaRentalRepository {
    const ps = buildPrismaService();
    return new PrismaRentalRepository(
      ps,
      new PrismaRentalExtensionPersistence(ps),
      new PrismaRentalNotaryContractPersistence(ps),
    );
  }

  function buildWorkContext(companyId = company, branchId = branch) {
    return {
      authorize: async () => ({ organizationId: org, companyId, branchId, roleId: roleIds.get('FRONT_OFFICE')!, roleName: 'FRONT_OFFICE', roleKey: 'FRONT_OFFICE' as const }),
    } as unknown as WorkContextAuthorizationService;
  }

  function buildMatrixAuth() {
    const matrixRepo = new PrismaRolePermissionMatrixRepository(buildPrismaService());
    return new MatrixAuthorizationService(matrixRepo);
  }

  function buildAudit() {
    return {
      recordLoginAttempt: async () => undefined,
      recordWorkContextSelection: async () => undefined,
      recordReservationEvent: async () => undefined,
      recordInquiryEvent: async () => undefined,
      recordAdminEvent: async () => undefined,
      recordRentalEvent: async () => undefined,
    } as any;
  }

  /** BR-CON-003: un alquiler nace siempre de una Consulta COTIZADA (con Quotation vigente) del mismo cliente y vehiculo. */
  async function quotedInquiry(vehicleId: string): Promise<string> {
    const inquiry = await prisma.inquiry.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        channel: 'WHATSAPP',
        touristUse: true,
        destination: 'Vilcashuaman',
        estimatedDays: 5,
        status: 'COTIZADA',
        version: 2,
        createdBy: 'seed-it',
      },
    });
    await prisma.quotation.create({
      data: {
        inquiryId: inquiry.id,
        operatingCompanyId: company,
        vehicleId,
        rateCardVersionId: 'RC-IT',
        destination: 'Vilcashuaman',
        estimatedDays: 5,
        amount: '500.00',
        currency: 'PEN',
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    return inquiry.id;
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa IT Rental' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede IT Rental' } });
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente IT Rental',
        documentType: 'DNI',
        documentNumber: `R${randomUUID().slice(0, 7)}`,
      },
    });
    await prisma.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        operatingCompanyId: company,
        plate: `IT-${vehicle.slice(0, 6)}`,
        brand: 'Nissan',
        model: 'Versa',
      },
    });
    await prisma.template.create({
      data: {
        organizationId: org,
        companyId: company,
        type: 'RENTAL_CONTRACT',
        name: 'Plantilla Estándar IT',
        version: 1,
        status: 'ACTIVE',
        documentUrl: 'https://storage.test/template-it.pdf',
        documentFormat: 'PDF',
        effectiveFrom: new Date('2026-01-01'),
        createdBy: 'seed-it',
        updatedBy: 'seed-it',
      },
    });
  }, 60000);

  afterAll(async () => {
    if (db) await db.stop();
  });

  it('ciclo DRAFT → VALIDATION → NOTARY_EVALUATION → CONTRACTING → PENDING_DELIVERY → ACTIVE', async () => {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const workContext = buildWorkContext();
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();
    const fleetVehicles = new PrismaFleetVehicleRepository(ps);
    const evidenceRepository = new PrismaRentalEvidenceRepository(ps);

    // 1. Crear alquiler
    const availabilityService = new VehicleOperationalAvailabilityService(ps, new SystemClock());
    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
      availabilityService,
    );
    // Periodo relativo para que la constraint rental_period_check siga siendo
    // valida independientemente de la fecha en que se ejecute la integracion.
    const startAt = new Date();
    const expectedEndAt = new Date(startAt.getTime() + 5 * 24 * 60 * 60 * 1000);
    const rental = await createHandler.execute(
      new CreateRentalCommand(
        UID,
        company,
        branch,
        customer,
        vehicle,
        'NORMAL',
        startAt,
        expectedEndAt,
        await quotedInquiry(vehicle),
      ),
    );
    expect(rental.status).toBe('DRAFT');
    const rentalId = rental.id;

    // 2. Validar documentos (DRAFT → VALIDATION)
    const validateHandler = new ValidateDocumentsHandler(rentalRepo, workContext, matrixAuth, txManager, audit);
    const validated = await validateHandler.execute(
      new ValidateDocumentsCommand(rentalId, UID, company, branch, rental.version, {
        identityDocumentValid: true,
        passportValid: false,
        foreignerCardValid: false,
        driverLicenseValid: true,
        addressOrStayProofValid: true,
      }),
    );
    expect(validated.status).toBe('VALIDATION');

    // 3. Registrar alcoholímetro FAVORABLE (VALIDATION → NOTARY_EVALUATION)
    await evidenceRepository.record({
      rentalId,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'VIDEO',
      zone: 'ALCOHOL_TEST',
      objectUrl: 'https://storage.test/alcohol-test-video.mp4',
      uploadedBy: UID,
    });
    await evidenceRepository.record({
      rentalId,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'PHOTO',
      zone: 'MTC',
      objectUrl: 'https://storage.test/mtc-record.jpg',
      uploadedBy: UID,
    });
    const alcoholHandler = new RegisterAlcoholTestHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      evidenceRepository,
    );
    const alcoholed = await alcoholHandler.execute(
      new RegisterAlcoholTestCommand(rentalId, UID, company, branch, validated.version, 'FAVORABLE', undefined, true, true),
    );
    expect(alcoholed.status).toBe('NOTARY_EVALUATION');
    expect(alcoholed.alcoholTestResult).toBe('FAVORABLE');

    // 4. Evaluar notaría (cliente sin alquileres previos → MANDATORY → CONTRACTING automático)
    await evidenceRepository.record({
      rentalId,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'PHOTO',
      zone: 'BIOMETRIC_SHEET',
      objectUrl: 'https://storage.googleapis.com/kairos-test/biometric-sheet.pdf',
      uploadedBy: UID,
    });
    const evaluateHandler = new EvaluateNotaryHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      evidenceRepository,
    );
    const evaluated = await evaluateHandler.execute(
      new EvaluateNotaryCommand(rentalId, UID, company, branch, alcoholed.version, true, false, undefined, 'NOTARY', undefined, undefined, undefined, NOTARY_OPEN_AT),
    );

    let contractingRental = evaluated.rental;

    if (evaluated.evaluation.requiresApproval) {
      // Aprobar excepción notarial (si el tercer camino fue activado)
      const approveHandler = new ApproveNotaryExceptionHandler(
        rentalRepo,
        buildWorkContext(),
        matrixAuth,
        txManager,
        audit,
        outbox,
      );
      contractingRental = await approveHandler.execute(
        new ApproveNotaryExceptionCommand(
          rentalId,
          UID,
          company,
          branch,
          evaluated.rental.version,
          'Excepcion aprobada por gerencia para prueba de integracion.',
        ),
      );
    }

    expect(contractingRental.status).toBe('CONTRACTING');

    // 5. Formalizar contrato (CONTRACTING → PENDING_DELIVERY)
    const formalizeHandler = new FormalizeContractHandler(
      rentalRepo,
      new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
    );
    // El pago del alquiler exige voucher (PAYMENT_VOUCHER del mismo alquiler).
    const rentVoucherId = randomUUID();
    await prisma.rentalDocument.create({
      data: { id: rentVoucherId, rentalId, documentType: 'PAYMENT_VOUCHER', objectUrl: `https://storage.googleapis.com/kairos-test/vouchers/${rentalId}/rent.jpg` },
    });
    const formalized = await formalizeHandler.execute(
      new FormalizeContractCommand(
        rentalId,
        UID,
        company,
        branch,
        contractingRental.version,
        `doc-ref-it-${randomUUID().slice(0, 8)}`,
        '500.00',
        'PEN',
        undefined,
        undefined,
        {
          method: 'EFECTIVO',
          operationNumber: 'REC-IT-0001',
          payerName: 'Cliente de integracion',
          payerIsExternalAgent: false,
          externalAgentVerified: false,
        },
        false,
        {
          method: 'EFECTIVO',
          amount: '500.00',
          voucherDocumentId: rentVoucherId,
        },
      ),
    );
    expect(formalized.status).toBe('PENDING_DELIVERY');

    // 6. Completar entrega (PENDING_DELIVERY → ACTIVE)
    const evidenceScope = { organizationId: org, operatingCompanyId: company, branchId: branch };
    for (let i = 0; i < 35; i++) {
      await evidenceRepository.record({
        rentalId,
        scope: evidenceScope,
        type: 'PHOTO',
        zone: 'FRONTAL',
        objectUrl: `https://storage.test/evidence-photo-${i}.jpg`,
        uploadedBy: UID,
      });
    }
    for (let i = 0; i < 3; i++) {
      await evidenceRepository.record({
        rentalId,
        scope: evidenceScope,
        type: 'VIDEO',
        zone: 'FRONTAL',
        objectUrl: `https://storage.test/evidence-video-${i}.mp4`,
        uploadedBy: UID,
      });
    }
    // A1: imprimir y asignar correlativo vigente antes de confirmar entrega
    const printHandler = new PrintRentalContractHandler(ps, workContext, matrixAuth, audit, new SystemClock());
    await printHandler.execute(new PrintRentalContractCommand(rentalId, UID, company, branch, false));

    const completeHandler = new CompleteDeliveryHandler(
      rentalRepo,
      fleetVehicles,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      evidenceRepository,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
    );
    const delivered = await completeHandler.execute(
      new CompleteDeliveryCommand(rentalId, UID, company, branch, formalized.version, 35, 3),
    );
    expect(delivered.status).toBe('ACTIVE');

    // Verificar que el alquiler queda correctamente guardado
    const getHandler = new GetRentalHandler(rentalRepo, workContext, matrixAuth);
    const fetched = await getHandler.execute(new GetRentalQuery(rentalId, UID, company, branch));
    expect(fetched.status).toBe('ACTIVE');
    expect(fetched.alcoholTestResult).toBe('FAVORABLE');
  }, 90000);

  it('alcoholimetro DESFAVORABLE cancela el alquiler por tolerancia cero (BR-ALQ-005)', async () => {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const workContext = buildWorkContext();
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();

    const vehicle2 = randomUUID();
    await prisma.vehicle.create({
      data: {
        id: vehicle2,
        organizationId: org,
        operatingCompanyId: company,
        plate: `IT2-${vehicle2.slice(0, 5)}`,
        brand: 'Kia',
        model: 'Picanto',
      },
    });

    const availabilityService = new VehicleOperationalAvailabilityService(ps, new SystemClock());
    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
      availabilityService,
    );
    const rental = await createHandler.execute(
      new CreateRentalCommand(
        UID,
        company,
        branch,
        customer,
        vehicle2,
        'NORMAL',
        new Date('2026-11-01T09:00:00Z'),
        new Date('2026-11-05T09:00:00Z'),
        await quotedInquiry(vehicle2),
      ),
    );

    const validateHandler = new ValidateDocumentsHandler(rentalRepo, workContext, matrixAuth, txManager, audit);
    const validated = await validateHandler.execute(
      new ValidateDocumentsCommand(rental.id, UID, company, branch, rental.version, {
        identityDocumentValid: true,
        passportValid: false,
        foreignerCardValid: false,
        driverLicenseValid: true,
        addressOrStayProofValid: true,
      }),
    );

    // Respuestas 2026-10-20 #10: DESFAVORABLE exige la foto de la prueba (zona ALCOHOL_TEST, sin hora) con el alquiler en VALIDATION.
    const alcoholEvidenceRepository = new PrismaRentalEvidenceRepository(ps);
    await alcoholEvidenceRepository.record({
      rentalId: rental.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'VIDEO',
      zone: 'ALCOHOL_TEST',
      objectUrl: 'https://storage.test/alcohol-test-video.mp4',
      uploadedBy: UID,
    });
    await alcoholEvidenceRepository.record({
      rentalId: rental.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'PHOTO',
      zone: 'ALCOHOL_TEST',
      objectUrl: 'https://storage.test/alcohol-test-photo.jpg',
      uploadedBy: UID,
    });
    const alcoholHandler = new RegisterAlcoholTestHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      alcoholEvidenceRepository,
    );
    const cancelled = await alcoholHandler.execute(
      new RegisterAlcoholTestCommand(rental.id, UID, company, branch, validated.version, 'DESFAVORABLE'),
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.alcoholTestResult).toBe('DESFAVORABLE');
  }, 60000);
});
