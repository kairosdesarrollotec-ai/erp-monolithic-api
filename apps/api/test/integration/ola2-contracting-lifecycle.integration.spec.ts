import { randomUUID } from 'crypto';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaRentalEvidenceRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-evidence.repository';
import { PrismaReservationRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation.repository';
import { PrismaInquiryRepository } from '../../src/modules/inquiries/infrastructure/persistence/prisma-inquiry.repository';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { RentalCreationGuard } from '../../src/modules/rentals/application/services/rental-creation.guard';
import { VehicleOperationalAvailabilityService } from '../../src/modules/fleet/application/services/vehicle-operational-availability.service';
import { SystemClock, ClockPort } from '../../src/common/application/ports/clock.port';
import { CreateRentalHandler } from '../../src/modules/rentals/application/commands/create-rental.handler';
import { CreateRentalCommand } from '../../src/modules/rentals/application/commands/create-rental.command';
import { ValidateDocumentsHandler } from '../../src/modules/rentals/application/commands/validate-documents.handler';
import { ValidateDocumentsCommand } from '../../src/modules/rentals/application/commands/validate-documents.command';
import { RegisterAlcoholTestHandler } from '../../src/modules/rentals/application/commands/register-alcohol-test.handler';
import { RegisterAlcoholTestCommand } from '../../src/modules/rentals/application/commands/register-alcohol-test.command';
import { EvaluateNotaryHandler } from '../../src/modules/rentals/application/commands/evaluate-notary.handler';
import { EvaluateNotaryCommand } from '../../src/modules/rentals/application/commands/evaluate-notary.command';
import { FormalizeContractHandler } from '../../src/modules/rentals/application/commands/formalize-contract.handler';
import { FormalizeContractCommand } from '../../src/modules/rentals/application/commands/formalize-contract.command';
import { PrintRentalContractHandler } from '../../src/modules/rentals/application/commands/print-rental-contract.handler';
import { PrintRentalContractCommand } from '../../src/modules/rentals/application/commands/print-rental-contract.command';
import { VoidContractNumberHandler } from '../../src/modules/rentals/application/commands/void-contract-number.handler';
import { VoidContractNumberCommand } from '../../src/modules/rentals/application/commands/void-contract-number.command';
import { ReopenContractingHandler } from '../../src/modules/rentals/application/commands/reopen-contracting.handler';
import { ReopenContractingCommand } from '../../src/modules/rentals/application/commands/reopen-contracting.command';
import { CreateRentalFromReservationHandler } from '../../src/modules/rentals/application/commands/create-rental-from-reservation.handler';
import { CreateRentalFromReservationCommand } from '../../src/modules/rentals/application/commands/create-rental-from-reservation.command';
import { CancelReservationHandler } from '../../src/modules/reservations/application/commands/cancel-reservation.handler';
import { CancelReservationCommand } from '../../src/modules/reservations/application/commands/cancel-reservation.command';
import { RequestEvidenceUploadSessionHandler } from '../../src/modules/rentals/application/commands/request-evidence-upload-session.handler';
import { RequestEvidenceUploadSessionCommand } from '../../src/modules/rentals/application/commands/request-evidence-upload-session.command';
import { RecordEvidenceHandler } from '../../src/modules/rentals/application/commands/record-evidence.handler';
import { RecordEvidenceCommand } from '../../src/modules/rentals/application/commands/record-evidence.command';
import { RentalEvidenceStoragePort } from '../../src/modules/rentals/application/ports/rental-evidence-storage.port';
import { PrismaTemplateRepository } from '../../src/modules/templates/infrastructure/persistence/prisma-template.repository';
import { ContractTemplateResolver } from '../../src/modules/rentals/application/services/contract-template-resolver';
import {
  InvalidRentAmountError,
  RentPaymentRequiredError,
  DestinationAccountNotFoundError,
  RentalAlreadyActiveError,
  EvidenceVideoLimitReachedError,
  ReservationStartDatePassedError,
  RentalStateConflictError,
} from '../../src/modules/rentals/domain/rental-errors';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaReturnRepository } from '../../src/modules/returns/infrastructure/persistence/prisma-return.repository';
import { PrismaReturnDamagePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-damage.persistence';
import { PrismaImmobilizationChargePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-immobilization-charge.persistence';
import { PrismaReturnEvidencePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-evidence.persistence';
import { PrismaReturnDepositSettlementPersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-deposit-settlement.persistence';
import { PrismaReturnOpenIncidentsPersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-open-incidents.persistence';
import { ReturnAccessService } from '../../src/modules/returns/application/services/return-access.service';
import { DepositReviewService } from '../../src/modules/returns/application/services/deposit-review.service';
import { CloseFinancialHandler } from '../../src/modules/returns/application/commands/close-financial.handler';
import { CloseFinancialCommand } from '../../src/modules/returns/application/commands/close-financial.command';
import { MANUAL_CHECK_KEYS } from '../../src/modules/returns/domain/deposit-review';

describe('Ola 2 — Ciclo de Contratación, Numeración, Volver y Evidencias (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;
  const org = randomUUID();
  let roleIds: Map<string, string>;
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const vehicle = randomUUID();
  let validBankAccountId: string;

  const UID = 'uid-it-ola2';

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

  function buildWorkContext(roleKey: 'FRONT_OFFICE' | 'GERENCIA' = 'FRONT_OFFICE') {
    return {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get(roleKey)!,
        roleName: roleKey,
        roleKey,
      }),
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

  const fakeStorage: RentalEvidenceStoragePort = {
    generateSignedUploadUrl: async (params) => ({
      uploadUrl: `https://storage.googleapis.com/test-bucket/upload/${params.rentalId}`,
      objectUrl: `https://storage.googleapis.com/test-bucket/evidence/${params.rentalId}/${randomUUID()}.${params.type === 'VIDEO' ? 'mp4' : 'jpg'}`,
    }),
    signReadUrl: async (url) => url,
  };

  async function quotedInquiry(vehicleId: string, amount = '500.00'): Promise<string> {
    const inquiry = await prisma.inquiry.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        channel: 'WHATSAPP',
        touristUse: true,
        destination: 'Cusco Valle',
        estimatedDays: 5,
        status: 'COTIZADA',
        version: 2,
        createdBy: 'seed-ola2',
      },
    });
    await prisma.quotation.create({
      data: {
        inquiryId: inquiry.id,
        operatingCompanyId: company,
        vehicleId,
        rateCardVersionId: 'RC-OLA2',
        destination: 'Cusco Valle',
        estimatedDays: 5,
        amount,
        currency: 'PEN',
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    return inquiry.id;
  }

  /** Crea un alquiler y lo avanza hasta CONTRACTING */
  async function createRentalUpToContracting(options: { inquiryId?: string } = {}) {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const workContext = buildWorkContext('FRONT_OFFICE');
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();
    const clock = new SystemClock();
    const availabilityService = new VehicleOperationalAvailabilityService(ps, clock);

    const inqId = options.inquiryId ?? (await quotedInquiry(vehicle));
    const startAt = new Date();
    const expectedEndAt = new Date(startAt.getTime() + 5 * 24 * 60 * 60 * 1000);

    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, clock),
      clock,
      availabilityService,
    );
    const created = await createHandler.execute(
      new CreateRentalCommand(
        UID,
        company,
        branch,
        customer,
        vehicle,
        'NORMAL',
        startAt,
        expectedEndAt,
        inqId,
      ),
    );

    const validateHandler = new ValidateDocumentsHandler(rentalRepo, workContext, matrixAuth, txManager, audit);
    const validated = await validateHandler.execute(
      new ValidateDocumentsCommand(created.id, UID, company, branch, created.version, {
        identityDocumentValid: true,
        passportValid: false,
        foreignerCardValid: false,
        driverLicenseValid: true,
        addressOrStayProofValid: true,
      }),
    );

    const evidenceRepo = new PrismaRentalEvidenceRepository(ps);
    await evidenceRepo.record({
      rentalId: created.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'VIDEO',
      zone: 'ALCOHOL_TEST',
      objectUrl: 'https://storage.googleapis.com/test-bucket/alcohol-test-video.mp4',
      uploadedBy: UID,
    });
    await evidenceRepo.record({
      rentalId: created.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'PHOTO',
      zone: 'MTC',
      objectUrl: 'https://storage.googleapis.com/test-bucket/mtc-record.jpg',
      uploadedBy: UID,
    });

    const alcoholHandler = new RegisterAlcoholTestHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      evidenceRepo,
    );
    const alcoholed = await alcoholHandler.execute(
      new RegisterAlcoholTestCommand(
        created.id,
        UID,
        company,
        branch,
        validated.version,
        'FAVORABLE',
        undefined,
        true,
        true,
      ),
    );

    await evidenceRepo.record({
      rentalId: created.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'PHOTO',
      zone: 'BIOMETRIC_SHEET',
      objectUrl: 'https://storage.googleapis.com/kairos-test/biometric-sheet-ola2.pdf',
      uploadedBy: UID,
    });
    const evalHandler = new EvaluateNotaryHandler(rentalRepo, workContext, matrixAuth, txManager, audit, outbox, evidenceRepo);
    const evaluated = await evalHandler.execute(
      new EvaluateNotaryCommand(created.id, UID, company, branch, alcoholed.version, true, false, undefined, 'NOTARY'),
    );

    return evaluated.rental;
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa Ola 2 IT' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede Cusco Ola 2' } });
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Ola 2 IT',
        documentType: 'DNI',
        documentNumber: `O${randomUUID().slice(0, 7)}`,
        status: 'VERDE',
      },
    });
    await prisma.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        operatingCompanyId: company,
        plate: `OL-${vehicle.slice(0, 5)}`,
        brand: 'Toyota',
        model: 'Hilux',
      },
    });
    await prisma.template.create({
      data: {
        organizationId: org,
        companyId: company,
        type: 'RENTAL_CONTRACT',
        name: 'Plantilla Ola 2 IT',
        version: 1,
        status: 'ACTIVE',
        documentUrl: 'https://storage.test/template-ola2.pdf',
        documentFormat: 'PDF',
        effectiveFrom: new Date('2026-01-01'),
        createdBy: 'seed-ola2',
        updatedBy: 'seed-ola2',
      },
    });

    const bankAccount = await prisma.companyBankAccount.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        bankName: 'BCP',
        accountNumber: '191-12345678-0-01',
        currency: 'PEN',
        active: true,
      },
    });
    validBankAccountId = bankAccount.id;
  }, 60000);

  afterAll(async () => {
    if (db) await db.stop();
  });

  describe('1. Formalizar con alquiler + garantía (Punto 1)', () => {
    it('exige rentPayment obligatorio y rechaza si falta', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const rental = await createRentalUpToContracting();

      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
      );

      await expect(
        formalizeHandler.execute(
          new FormalizeContractCommand(
            rental.id,
            UID,
            company,
            branch,
            rental.version,
            'doc-ref-1',
            '500.00',
            'PEN',
            undefined,
            undefined,
            {
              method: 'EFECTIVO',
              operationNumber: 'REC-IT-001',
              payerName: 'Cliente IT',
              payerIsExternalAgent: false,
              externalAgentVerified: false,
            },
            false,
            undefined, // rentPayment faltante
          ),
        ),
      ).rejects.toThrow(RentPaymentRequiredError);
    });

    it('rechaza si rentPayment.amount es menor al alquiler exigido (INVALID_RENT_AMOUNT 422)', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const rental = await createRentalUpToContracting();

      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
      );

      await expect(
        formalizeHandler.execute(
          new FormalizeContractCommand(
            rental.id,
            UID,
            company,
            branch,
            rental.version,
            'doc-ref-2',
            '500.00',
            'PEN',
            undefined,
            undefined,
            {
              method: 'EFECTIVO',
              operationNumber: 'REC-IT-002',
              payerName: 'Cliente IT',
              payerIsExternalAgent: false,
              externalAgentVerified: false,
            },
            false,
            {
              method: 'EFECTIVO',
              amount: '200.00', // Exigido: 500.00
            },
          ),
        ),
      ).rejects.toThrow(InvalidRentAmountError);
    });

    it('valida cuenta bancaria destino en transferencia y rechaza si no existe (404 DESTINATION_ACCOUNT_NOT_FOUND)', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const rental = await createRentalUpToContracting();

      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
      );

      await expect(
        formalizeHandler.execute(
          new FormalizeContractCommand(
            rental.id,
            UID,
            company,
            branch,
            rental.version,
            'doc-ref-3',
            '500.00',
            'PEN',
            undefined,
            undefined,
            {
              method: 'EFECTIVO',
              operationNumber: 'REC-IT-003',
              payerName: 'Cliente IT',
              payerIsExternalAgent: false,
              externalAgentVerified: false,
            },
            false,
            {
              method: 'TRANSFERENCIA',
              amount: '500.00',
              destinationBankAccountId: randomUUID(), // cuenta inexistente
            },
          ),
        ),
      ).rejects.toThrow(DestinationAccountNotFoundError);
    });

    it('formaliza exitosamente con garantía y alquiler completos pasando a PENDING_DELIVERY', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const rental = await createRentalUpToContracting();

      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
      );

      const formalized = await formalizeHandler.execute(
        new FormalizeContractCommand(
          rental.id,
          UID,
          company,
          branch,
          rental.version,
          'doc-ref-success',
          '500.00',
          'PEN',
          undefined,
          undefined,
          {
            method: 'EFECTIVO',
            operationNumber: 'REC-IT-004',
            payerName: 'Cliente IT',
            payerIsExternalAgent: false,
            externalAgentVerified: false,
          },
          true,
          {
            method: 'TRANSFERENCIA',
            amount: '500.00',
            destinationBankAccountId: validBankAccountId,
            operationNumber: 'OP-123456',
          },
        ),
      );

      expect(formalized.status).toBe('PENDING_DELIVERY');
      const inDb = await prisma.rentalPayment.findMany({ where: { rentalId: rental.id } });
      expect(inDb.length).toBe(1);
      expect(inDb[0].amount.toString()).toBe('500');
    });
  });

  describe('2. Numeración de contratos concurrente y anulación (T8)', () => {
    it('dos formalizaciones en la misma sede asignan correlativos consecutivos sin colisión', async () => {
      const ps = buildPrismaService();
      const clock = new SystemClock();
      const printHandler = new PrintRentalContractHandler(
        ps,
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        buildAudit(),
        clock,
      );

      // Crear dos alquileres formalizados listos para imprimir
      const r1 = await createRentalUpToContracting();
      const r2 = await createRentalUpToContracting();

      const formalizeHandler = new FormalizeContractHandler(
        buildRentalRepository(),
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
      );

      await formalizeHandler.execute(
        new FormalizeContractCommand(r1.id, UID, company, branch, r1.version, 'doc-r1', '500.00', 'PEN', undefined, undefined, { method: 'EFECTIVO', operationNumber: 'REC-001', payerName: 'C1', payerIsExternalAgent: false, externalAgentVerified: false }, false, { method: 'EFECTIVO', amount: '500.00' }),
      );
      await formalizeHandler.execute(
        new FormalizeContractCommand(r2.id, UID, company, branch, r2.version, 'doc-r2', '500.00', 'PEN', undefined, undefined, { method: 'EFECTIVO', operationNumber: 'REC-002', payerName: 'C2', payerIsExternalAgent: false, externalAgentVerified: false }, false, { method: 'EFECTIVO', amount: '500.00' }),
      );

      // Imprimir r1 y r2
      const [res1, res2] = await Promise.all([
        printHandler.execute(new PrintRentalContractCommand(r1.id, UID, company, branch, false)),
        printHandler.execute(new PrintRentalContractCommand(r2.id, UID, company, branch, false)),
      ]);

      expect(res1.correlativeNumber).toBeDefined();
      expect(res2.correlativeNumber).toBeDefined();
      expect(res1.correlativeNumber).not.toEqual(res2.correlativeNumber);
      expect(Math.abs((res1.sequenceNumber ?? 0) - (res2.sequenceNumber ?? 0))).toBe(1);

      // Reimpresión no incrementa correlativo
      const reprint = await printHandler.execute(
        new PrintRentalContractCommand(r1.id, UID, company, branch, false),
      );
      expect(reprint.correlativeNumber).toBe(res1.correlativeNumber);
      expect(reprint.isReprint).toBe(true);
    });

    it('anula número de correlativo con motivo válido de al menos 5 caracteres', async () => {
      const ps = buildPrismaService();
      const clock = new SystemClock();
      const r = await createRentalUpToContracting();

      const formalizeHandler = new FormalizeContractHandler(
        buildRentalRepository(),
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
      );
      await formalizeHandler.execute(
        new FormalizeContractCommand(r.id, UID, company, branch, r.version, 'doc-void', '500.00', 'PEN', undefined, undefined, { method: 'EFECTIVO', operationNumber: 'REC-VOID', payerName: 'C', payerIsExternalAgent: false, externalAgentVerified: false }, false, { method: 'EFECTIVO', amount: '500.00' }),
      );

      const printHandler = new PrintRentalContractHandler(ps, buildWorkContext('FRONT_OFFICE'), buildMatrixAuth(), buildAudit(), clock);
      const printed = await printHandler.execute(new PrintRentalContractCommand(r.id, UID, company, branch, false));

      const voidHandler = new VoidContractNumberHandler(ps, buildWorkContext('FRONT_OFFICE'), buildMatrixAuth(), buildAudit(), clock);
      const voidResult = await voidHandler.execute(
        new VoidContractNumberCommand(r.id, UID, company, branch, 'Error en datos de impresión del cliente'),
      );

      expect(voidResult.isVoided).toBe(true);
      expect(voidResult.voidReason).toBe('Error en datos de impresión del cliente');

      const contractDb = await ps.rentalContract.findFirst({ where: { rentalId: r.id } });
      expect(contractDb?.isVoided).toBe(true);
      expect(contractDb?.voidReason).toBe('Error en datos de impresión del cliente');
    });
  });

  describe('3. Política de Volver y Reapertura autorizada por Gerencia (T9)', () => {
    it('permite re-guardar paso 2 en VALIDATION y actualiza datos sin error', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const workContext = buildWorkContext('FRONT_OFFICE');
      const matrixAuth = buildMatrixAuth();
      const txManager = new PrismaTransactionManager(ps);
      const audit = buildAudit();

      const rental = await createRentalUpToContracting();
      // En CONTRACTING: re-validar documentos
      const validateHandler = new ValidateDocumentsHandler(rentalRepo, workContext, matrixAuth, txManager, audit);
      const updated = await validateHandler.execute(
        new ValidateDocumentsCommand(rental.id, UID, company, branch, rental.version, {
          identityDocumentValid: true,
          passportValid: false,
          foreignerCardValid: false,
          driverLicenseValid: true,
          addressOrStayProofValid: true,
        }),
      );
      expect(updated.id).toBe(rental.id);
    });

    it('en PENDING_DELIVERY re-guardar directo falla con conflicto de estado', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const workContext = buildWorkContext('FRONT_OFFICE');
      const matrixAuth = buildMatrixAuth();
      const txManager = new PrismaTransactionManager(ps);
      const audit = buildAudit();

      const rental = await createRentalUpToContracting();
      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        workContext,
        matrixAuth,
        txManager,
        audit,
        new PrismaOutboxEventRepository(ps),
      );
      const formalized = await formalizeHandler.execute(
        new FormalizeContractCommand(rental.id, UID, company, branch, rental.version, 'doc-pd', '500.00', 'PEN', undefined, undefined, { method: 'EFECTIVO', operationNumber: 'REC-PD', payerName: 'C', payerIsExternalAgent: false, externalAgentVerified: false }, false, { method: 'EFECTIVO', amount: '500.00' }),
      );
      expect(formalized.status).toBe('PENDING_DELIVERY');

      // Intentar re-evaluar notaría directamente
      const evalHandler = new EvaluateNotaryHandler(
        rentalRepo,
        workContext,
        matrixAuth,
        txManager,
        audit,
        new PrismaOutboxEventRepository(ps),
        new PrismaRentalEvidenceRepository(ps),
      );
      await expect(
        evalHandler.execute(new EvaluateNotaryCommand(rental.id, UID, company, branch, formalized.version, true, false, undefined, 'NOTARY')),
      ).rejects.toThrow(RentalStateConflictError);
    });

    it('en PENDING_DELIVERY solo vuelve mediante ReopenContractingHandler con Gerencia y motivo válido', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const workContextGerencia = buildWorkContext('GERENCIA');
      const workContextFront = buildWorkContext('FRONT_OFFICE');
      const matrixAuth = buildMatrixAuth();
      const txManager = new PrismaTransactionManager(ps);
      const audit = buildAudit();
      const outbox = new PrismaOutboxEventRepository(ps);
      const clock = new SystemClock();

      const rental = await createRentalUpToContracting();
      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        new ContractTemplateResolver(new PrismaTemplateRepository(ps)),
        workContextFront,
        matrixAuth,
        txManager,
        audit,
        outbox,
      );
      const formalized = await formalizeHandler.execute(
        new FormalizeContractCommand(rental.id, UID, company, branch, rental.version, 'doc-reopen', '500.00', 'PEN', undefined, undefined, { method: 'EFECTIVO', operationNumber: 'REC-REOPEN', payerName: 'C', payerIsExternalAgent: false, externalAgentVerified: false }, true, { method: 'EFECTIVO', amount: '500.00' }),
      );

      // Asignar número de contrato imprimiendo
      const printHandler = new PrintRentalContractHandler(ps, workContextFront, matrixAuth, audit, clock);
      await printHandler.execute(new PrintRentalContractCommand(rental.id, UID, company, branch, false));

      const reopenHandlerFront = new ReopenContractingHandler(ps, workContextFront, matrixAuth, audit, outbox, clock);
      // Falla si no es Gerencia
      await expect(
        reopenHandlerFront.execute(new ReopenContractingCommand(rental.id, UID, company, branch, formalized.version, 'Motivo de reapertura')),
      ).rejects.toThrow(ForbiddenException);

      // Con Gerencia y motivo válido
      const reopenHandlerGerencia = new ReopenContractingHandler(ps, workContextGerencia, matrixAuth, audit, outbox, clock);
      const reopened = await reopenHandlerGerencia.execute(
        new ReopenContractingCommand(rental.id, UID, company, branch, formalized.version, 'Cambio de conductor solicitado por el cliente'),
      );

      expect(reopened.status).toBe('CONTRACTING');
      expect(reopened.contractRequiresRecheck).toBe(true);

      // Verificar que el contrato anuló el número y reseteó firma/huella pero conservó el pago
      const contractDb = await ps.rentalContract.findFirst({ where: { rentalId: rental.id } });
      expect(contractDb?.status).toBe('PENDING');
      expect(contractDb?.isVoided).toBe(true);
      expect(contractDb?.fingerprintTaken).toBe(false);

      const paymentsDb = await ps.rentalPayment.findMany({ where: { rentalId: rental.id } });
      expect(paymentsDb.length).toBe(1); // Pagos conservados
    });

    it('en ACTIVE bloquea cualquier reapertura con RentalAlreadyActiveError (422)', async () => {
      const ps = buildPrismaService();
      const clock = new SystemClock();
      const workContextGerencia = buildWorkContext('GERENCIA');
      const reopenHandler = new ReopenContractingHandler(
        ps,
        workContextGerencia,
        buildMatrixAuth(),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
        clock,
      );

      // Crear un alquiler en ACTIVE directamente para el test
      const activeRental = await ps.rental.create({
        data: {
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          customerId: customer,
          vehicleId: vehicle,
          status: 'ACTIVE',
          version: 10,
          createdBy: UID,
          updatedBy: UID,
        },
      });

      await expect(
        reopenHandler.execute(
          new ReopenContractingCommand(activeRental.id, UID, company, branch, 10, 'Intento en activo'),
        ),
      ).rejects.toThrow(RentalAlreadyActiveError);
    });
  });

  describe('4. Casos B1 y B2', () => {
    it('B1: cancelación por no-show sin nota asigna nota por defecto y cancela reserva y consulta origen', async () => {
      const ps = buildPrismaService();
      const workContext = buildWorkContext('GERENCIA');
      const matrixAuth = buildMatrixAuth();
      const resRepo = new PrismaReservationRepository(ps);

      // Crear consulta y reserva
      const inq = await prisma.inquiry.create({
        data: {
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          customerId: customer,
          channel: 'WHATSAPP',
          touristUse: true,
          destination: 'Pisac',
          estimatedDays: 2,
          status: 'CONVERTIDA',
          version: 1,
          createdBy: UID,
        },
      });

      const startDate = new Date('2026-11-20T10:00:00Z');
      const endDate = new Date('2026-11-22T10:00:00Z');
      const reservation = await prisma.reservation.create({
        data: {
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          customerId: customer,
          vehicleId: vehicle,
          inquiryId: inq.id,
          status: 'CONFIRMED',
          version: 1,
          startAt: startDate,
          endAt: endDate,
          channelMode: 'PRESENCIAL',
          requiredPaymentAmount: '300.00',
          currency: 'PEN',
          paymentPolicyVersion: 1,
          paymentAmount: '300.00',
          paymentMethod: 'EFECTIVO',
          paymentValidatedAt: new Date(),
          documentsCompletedAt: new Date(),
          confirmedAt: new Date(),
          createdBy: UID,
        },
      });

      class FutureClock extends ClockPort {
        now() {
          return new Date('2026-11-25T12:00:00Z'); // Pasó la fecha pactada
        }
      }

      const cancelHandler = new CancelReservationHandler(
        resRepo,
        workContext,
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
        new PrismaTransactionManager(ps),
        matrixAuth,
        new FutureClock(),
      );

      const cancelled = await cancelHandler.execute(
        new CancelReservationCommand(
          reservation.id,
          UID,
          company,
          branch,
          1,
          'NO_SHOW',
          undefined, // Sin nota provista
        ),
      );

      expect(cancelled.status).toBe('CANCELLED');
      const inqDb = await prisma.inquiry.findUnique({ where: { id: inq.id } });
      expect(inqDb?.status).toBe('CANCELADA');
      expect(inqDb?.closedReason).toContain('Cliente no se presentó');
    });

    it('B2: reserva con fecha de inicio pasada exige lateArrivalReason y revalida solapes con fechas reales', async () => {
      const ps = buildPrismaService();
      const clock = new SystemClock();
      const availabilityService = new VehicleOperationalAvailabilityService(ps, clock);
      const rentalRepo = buildRentalRepository();

      const startDate = new Date(Date.now() - 48 * 3600 * 1000); // 2 días atrás
      const endDate = new Date(Date.now() + 24 * 3600 * 1000);

      const reservation = await prisma.reservation.create({
        data: {
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          customerId: customer,
          vehicleId: vehicle,
          status: 'CONFIRMED',
          version: 1,
          startAt: startDate,
          endAt: endDate,
          channelMode: 'PRESENCIAL',
          requiredPaymentAmount: '300.00',
          currency: 'PEN',
          paymentPolicyVersion: 1,
          paymentAmount: '300.00',
          paymentMethod: 'EFECTIVO',
          paymentValidatedAt: new Date(),
          documentsCompletedAt: new Date(),
          confirmedAt: new Date(),
          createdBy: UID,
        },
      });

      const handler = new CreateRentalFromReservationHandler(
        rentalRepo,
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        new PrismaTransactionManager(ps),
        buildAudit(),
        new PrismaOutboxEventRepository(ps),
        clock,
        availabilityService,
      );

      // Sin lateArrivalReason falla
      await expect(
        handler.execute(
          new CreateRentalFromReservationCommand(UID, company, branch, reservation.id, 'NORMAL', undefined),
        ),
      ).rejects.toThrow(ReservationStartDatePassedError);

      // Con lateArrivalReason >= 5 chars crea el alquiler
      const rental = await handler.execute(
        new CreateRentalFromReservationCommand(
          UID,
          company,
          branch,
          reservation.id,
          'NORMAL',
          'Vuelo retrasado 24 horas por clima',
        ),
      );

      expect(rental.status).toBe('DRAFT');
      expect(rental.reservationId).toBe(reservation.id);
    });
  });

  describe('5. Videos de entrega y tope (T10 / Punto 8)', () => {
    it('video de alcoholemia en paso 2 no consume el tope de videos del checklist', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const evidenceRepo = new PrismaRentalEvidenceRepository(ps);

      const rental = await createRentalUpToContracting();

      // Subir video de alcoholímetro en VALIDATION
      // Simular que el alquiler está en VALIDATION
      await ps.rental.update({
        where: { id: rental.id },
        data: { status: 'VALIDATION' },
      });

      const sessionHandler = new RequestEvidenceUploadSessionHandler(
        fakeStorage,
        rentalRepo,
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        evidenceRepo,
      );

      const session = await sessionHandler.execute(
        new RequestEvidenceUploadSessionCommand(
          rental.id,
          UID,
          company,
          branch,
          'VIDEO',
          'ALCOHOL_TEST',
          'video/mp4',
          5000000,
        ),
      );

      expect(session.uploadUrl).toBeDefined();

      // El conteo de videos de entrega debe seguir siendo 0
      const counts = await evidenceRepo.countByType(rental.id, {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
      });
      expect(counts.videos).toBe(0);
    });

    it('el 4to video de carrocería/cabina es rechazado con EvidenceVideoLimitReachedError (EVIDENCE_VIDEO_LIMIT_REACHED)', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const evidenceRepo = new PrismaRentalEvidenceRepository(ps);

      const rental = await createRentalUpToContracting();
      // Avanzar a PENDING_DELIVERY
      await ps.rental.update({
        where: { id: rental.id },
        data: { status: 'PENDING_DELIVERY' },
      });

      const scope = { organizationId: org, operatingCompanyId: company, branchId: branch };

      // Registrar 3 videos de entrega (máximo permitido)
      for (let i = 1; i <= 3; i++) {
        await evidenceRepo.record({
          rentalId: rental.id,
          scope,
          type: 'VIDEO',
          zone: 'FRONTAL',
          objectUrl: `https://storage.googleapis.com/test-bucket/video-${i}.mp4`,
          uploadedBy: UID,
        });
      }

      const sessionHandler = new RequestEvidenceUploadSessionHandler(
        fakeStorage,
        rentalRepo,
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        evidenceRepo,
      );

      // Intentar solicitar sesión de subida de un 4to video
      await expect(
        sessionHandler.execute(
          new RequestEvidenceUploadSessionCommand(
            rental.id,
            UID,
            company,
            branch,
            'VIDEO',
            'LATERAL_DERECHO',
            'video/mp4',
            5000000,
          ),
        ),
      ).rejects.toThrow(EvidenceVideoLimitReachedError);

      // Intentar registrar un 4to video con RecordEvidenceHandler
      const recordHandler = new RecordEvidenceHandler(
        evidenceRepo,
        rentalRepo,
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
      );

      await expect(
        recordHandler.execute(
          new RecordEvidenceCommand(
            rental.id,
            UID,
            company,
            branch,
            'VIDEO',
            'LATERAL_DERECHO',
            'https://storage.googleapis.com/test-bucket/video-4.mp4',
          ),
        ),
      ).rejects.toThrow(EvidenceVideoLimitReachedError);
    });
  });

  describe('6. DEC-ALQ-RESERVA-ANTICIPO-001 (7-dic-2026): reserva como anticipo de garantía y liquidación en devolución', () => {
    it('puntos 9 y 10: formaliza con reserva 300 / garantía 800 / alquiler 300 en registros separados y en devolución deposit-review + close-financial calculan depositedAmount = 800', async () => {
      const ps = buildPrismaService();
      const rentalRepo = buildRentalRepository();
      const templateRepo = new PrismaTemplateRepository(ps);
      const templateResolver = new ContractTemplateResolver(templateRepo);
      const txManager = new PrismaTransactionManager(ps);
      const outbox = new PrismaOutboxEventRepository(ps);

      // Vehículo QA con garantía S/ 800 y tarifa Normal S/ 100/día
      const vehResId = randomUUID();
      await prisma.vehicle.create({
        data: {
          id: vehResId,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          plate: `QAG-${vehResId.slice(0, 4).toUpperCase()}`,
          brand: 'Toyota',
          model: 'Yaris',
          year: 2024,
          status: 'AVAILABLE',
          dailyRate: 100,
          rateNormal: 100,
          depositMinimum: 800,
          passengerCapacity: 5,
          fuelPenaltyPerLine: 35,
          fuelMaxLines: 12,
        },
      });

      const startAt = new Date('2026-12-07T10:00:00.000Z');
      const endAt = new Date('2026-12-10T10:00:00.000Z'); // 3 días x 100 = 300

      // Reserva confirmada por S/ 300.00 (anticipo de garantía)
      const resId = randomUUID();
      await prisma.reservation.create({
        data: {
          id: resId,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          customerId: customer,
          vehicleId: vehResId,
          status: 'CONVERTED',
          channelMode: 'PRESENCIAL',
          startAt,
          endAt,
          requiredPaymentAmount: 300,
          currency: 'PEN',
          paymentPolicyVersion: 1,
          paymentValidatedAt: new Date('2026-12-06T12:00:00.000Z'),
          documentsCompletedAt: new Date('2026-12-06T12:00:00.000Z'),
          confirmedAt: new Date('2026-12-06T12:05:00.000Z'),
          createdBy: UID,
        },
      });

      // Alquiler en CONTRACTING vinculado a la reserva
      const rentalId = randomUUID();
      await prisma.rental.create({
        data: {
          id: rentalId,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          reservationId: resId,
          customerId: customer,
          vehicleId: vehResId,
          planCode: 'NORMAL',
          status: 'CONTRACTING',
          startAt,
          expectedEndAt: endAt,
          createdBy: UID,
          updatedBy: UID,
        },
      });

      // Punto 9: Formalizar contrato con reserva 300 -> diferencia garantía 500 + alquiler completo 300
      const formalizeHandler = new FormalizeContractHandler(
        rentalRepo,
        templateResolver,
        buildWorkContext('FRONT_OFFICE'),
        buildMatrixAuth(),
        txManager,
        buildAudit(),
        outbox,
      );

      const formalized = await formalizeHandler.execute(
        new FormalizeContractCommand(
          rentalId,
          UID,
          company,
          branch,
          1,
          'doc-qa-reserva-anticipo',
          '800.00',
          'PEN',
          undefined,
          undefined,
          {
            method: 'EFECTIVO',
            operationNumber: 'REC-GAR-500',
            payerName: 'Cliente QA Reserva',
            payerIsExternalAgent: false,
            externalAgentVerified: false,
          },
          true,
          {
            method: 'EFECTIVO',
            amount: '300.00',
            operationNumber: 'REC-ALQ-300',
          },
        ),
      );

      expect(formalized.status).toBe('PENDING_DELIVERY');

      // Verificar separación en BD: rental_deposits vs rental_payments
      const depositRow = await prisma.rentalDeposit.findUnique({ where: { rentalId } });
      const rentPaymentRows = await prisma.rentalPayment.findMany({ where: { rentalId } });

      expect(depositRow).not.toBeNull();
      expect(Number(depositRow!.originalAmount)).toBe(800);
      expect(Number(depositRow!.reservationCreditAmount)).toBe(300);
      expect(Number(depositRow!.paymentAmount)).toBe(500);
      expect(depositRow!.status).toBe('HELD');

      expect(rentPaymentRows).toHaveLength(1);
      expect(Number(rentPaymentRows[0].amount)).toBe(300);
      expect(rentPaymentRows[0].status).toBe('PAID');

      // Punto 10: Devolución posterior -> deposit-review y close-financial calculan depositedAmount = 800 (no 500)
      await prisma.rental.update({
        where: { id: rentalId },
        data: { status: 'RETURN_IN_PROGRESS' },
      });

      const returnId = randomUUID();
      const receivedAt = new Date('2026-12-10T10:00:00.000Z');
      await prisma.rentalReturn.create({
        data: {
          id: returnId,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          rentalId,
          vehicleId: vehResId,
          customerId: customer,
          status: 'SIN_DANOS',
          custodyHolder: 'VELOXRENT',
          scheduledAt: endAt,
          receivedAt,
          inspectedAt: receivedAt,
          alcoholTestResult: 'FAVORABLE',
          returnIdentityVerified: true,
          returnIdentityDocumentType: 'DNI',
          returnIdentityDocumentNumber: '44556677',
          returnIdentityMatchesHolder: true,
          returnIdentityResult: 'CONFORME',
          createdBy: UID,
          updatedBy: UID,
        },
      });

      // Evidencia mínima del checklist de devolución (35 fotos + 3 videos) para habilitar canRelease
      await prisma.returnEvidence.createMany({
        data: [
          ...Array.from({ length: 35 }, (_, idx) => ({
            organizationId: org,
            operatingCompanyId: company,
            returnId,
            type: 'PHOTO' as const,
            zone: `ZONA_QA_${idx + 1}`,
            objectUrl: `https://storage.googleapis.com/test-bucket/returns/${returnId}/photo-${idx + 1}.jpg`,
            uploadedBy: UID,
          })),
          ...Array.from({ length: 3 }, (_, idx) => ({
            organizationId: org,
            operatingCompanyId: company,
            returnId,
            type: 'VIDEO' as const,
            zone: `VIDEO_QA_${idx + 1}`,
            objectUrl: `https://storage.googleapis.com/test-bucket/returns/${returnId}/video-${idx + 1}.mp4`,
            uploadedBy: UID,
          })),
        ],
      });

      // Revisión previa de garantía completada y conforme
      await prisma.depositReview.create({
        data: {
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          returnId,
          reviewed: true,
          canRelease: true,
          reviewedAt: receivedAt,
          reviewedBy: UID,
          reviewerName: 'Operador QA',
          manualAnswers: MANUAL_CHECK_KEYS.map((checkKey) => ({ checkKey, applies: false })),
          createdBy: UID,
          updatedBy: UID,
        },
      });

      const returnRepo = new PrismaReturnRepository(
        ps,
        new PrismaReturnDamagePersistence(ps),
        new PrismaImmobilizationChargePersistence(ps),
        new PrismaReturnEvidencePersistence(ps),
      );
      const openIncidents = new PrismaReturnOpenIncidentsPersistence(ps);
      const depositReviewService = new DepositReviewService(ps, returnRepo, rentalRepo, openIncidents);
      const scope = { organizationId: org, operatingCompanyId: company, branchId: branch };

      const review = await depositReviewService.compute({
        returnId,
        scope,
        now: receivedAt,
      });

      expect(review.depositedAmount).toBe(800);
      expect(review.response.depositedAmount).toBe(800);
      expect(review.response.contractDepositAmount).toBe(800);
      expect(review.response.suggestedRefundAmount).toBe(800);
      expect(review.response.canRelease).toBe(true);

      const closeFinancial = new CloseFinancialHandler(
        new ReturnAccessService(buildWorkContext('GERENCIA'), buildMatrixAuth()),
        returnRepo,
        rentalRepo,
        new PrismaReturnDepositSettlementPersistence(ps),
        txManager,
        buildAudit(),
        outbox,
        openIncidents,
        undefined,
        depositReviewService,
      );

      const closedFin = await closeFinancial.execute(
        new CloseFinancialCommand(returnId, UID, company, branch, 1, 800, 0, 'Devolución íntegra garantía QA'),
      );

      expect(closedFin.status).toBe('CIERRE_FINANCIERO');
      expect(closedFin.guaranteeAmount).toBe(800);
      expect(closedFin.refundedAmount).toBe(800);
      expect(closedFin.retainedAmount).toBe(0);
      expect(closedFin.extraToCollect).toBe(0);

      const settledDeposit = await prisma.rentalDeposit.findUnique({ where: { rentalId } });
      expect(settledDeposit?.status).toBe('RETURNED');
    });
  });
});
