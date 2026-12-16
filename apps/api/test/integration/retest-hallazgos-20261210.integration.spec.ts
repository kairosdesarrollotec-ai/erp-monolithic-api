import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { SystemClock } from '../../src/common/application/ports/clock.port';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaRentalEvidenceRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-evidence.repository';
import { PrismaTemplateRepository } from '../../src/modules/templates/infrastructure/persistence/prisma-template.repository';
import { ContractTemplateResolver } from '../../src/modules/rentals/application/services/contract-template-resolver';
import { RentalCreationGuard } from '../../src/modules/rentals/application/services/rental-creation.guard';
import { VehicleOperationalAvailabilityService } from '../../src/modules/fleet/application/services/vehicle-operational-availability.service';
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
import { AuthorizeExtensionHandler } from '../../src/modules/rentals/application/commands/authorize-extension.handler';
import { AuthorizeExtensionCommand } from '../../src/modules/rentals/application/commands/authorize-extension.command';
import { GetRentalFileHandler } from '../../src/modules/rentals/application/queries/get-rental-file.handler';
import { GetRentalFileQuery } from '../../src/modules/rentals/application/queries/get-rental-file.query';
import { PrismaPaymentMovementRepository } from '../../src/modules/payments/infrastructure/persistence/prisma-payment-movement.repository';
import { ListPendingChargesHandler } from '../../src/modules/payments/application/queries/list-pending-charges.handler';
import { ListPendingChargesQuery } from '../../src/modules/payments/application/queries/list-pending-charges.query';
import { PaymentAccessService } from '../../src/modules/payments/application/services/payment-access.service';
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
import { CloseReturnHandler } from '../../src/modules/returns/application/commands/close-return.handler';
import { CloseReturnCommand } from '../../src/modules/returns/application/commands/close-return.command';
import { CompleteInspectionHandler } from '../../src/modules/returns/application/commands/complete-inspection.handler';
import { CompleteInspectionCommand } from '../../src/modules/returns/application/commands/complete-inspection.command';
import {
  HolderNotificationRequiredError,
  MissingResponsibilityDocumentError,
} from '../../src/modules/returns/domain/return-errors';
import { toReturnResponse } from '../../src/modules/returns/presentation/http/return.mapper';
import { PrismaFleetVehicleRepository } from '../../src/modules/fleet/infrastructure/persistence/prisma-fleet-vehicle.repository';
import { PrismaCustomerRepository } from '../../src/modules/customers/infrastructure/persistence/prisma-customer.repository';
import { CreateCustomerHandler } from '../../src/modules/customers/application/commands/create-customer.handler';
import { CreateCustomerCommand } from '../../src/modules/customers/application/commands/create-customer.command';
import { CustomerAccessService } from '../../src/modules/customers/application/services/customer-access.service';
import { PrismaInquiryRepository } from '../../src/modules/inquiries/infrastructure/persistence/prisma-inquiry.repository';
import { CompleteQuickInquiryHandler } from '../../src/modules/inquiries/application/commands/complete-quick-inquiry.handler';
import { CompleteQuickInquiryCommand } from '../../src/modules/inquiries/application/commands/complete-quick-inquiry.command';
import { ConvertToReservationHandler } from '../../src/modules/inquiries/application/commands/convert-to-reservation.handler';
import { ConvertToReservationCommand } from '../../src/modules/inquiries/application/commands/convert-to-reservation.command';
import { ProvisionalQuotingGuard } from '../../src/modules/inquiries/application/services/provisional-quoting.guard';
import { CreateVehicleHandler } from '../../src/modules/fleet/application/commands/create-vehicle.handler';
import { CreateVehicleCommand } from '../../src/modules/fleet/application/commands/create-vehicle.command';
import { FleetAccessService } from '../../src/modules/fleet/application/services/fleet-access.service';
import { PrismaReservationRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation.repository';
import { PrismaReservationDepositPolicyRepository } from '../../src/modules/parameters/infrastructure/persistence/prisma-reservation-deposit-policy.repository';
import { ReservationExceedsGuaranteeError } from '../../src/modules/reservations/domain/reservation-errors';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

// El horario de notaría se evalúa con la hora de asistencia: se fija un martes 10:00 (Lima), dentro del horario,
// para que estas pruebas no dependan de la hora en que corra el CI (después de las 19:00 la matriz exige doble garantía).
const NOTARY_OPEN_AT = new Date('2026-12-15T15:00:00Z');

describe('Hallazgos re-test 10-dic-2026 — Integración Postgres real (H-P1, H-P1b, H-D2, H-D3, H-N21)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customerId = randomUUID();
  const vehicle1Id = randomUUID();
  const vehicle2Id = randomUUID();
  const UID = 'uid-retest-qa';
  let roleIds: Map<string, string>;

  const ps = () => prisma as unknown as PrismaService;
  const buildRentalRepo = () =>
    new PrismaRentalRepository(
      ps(),
      new PrismaRentalExtensionPersistence(ps()),
      new PrismaRentalNotaryContractPersistence(ps()),
    );
  const buildReturnRepo = () =>
    new PrismaReturnRepository(
      ps(),
      new PrismaReturnDamagePersistence(ps()),
      new PrismaImmobilizationChargePersistence(ps()),
      new PrismaReturnEvidencePersistence(ps()),
      new PrismaReturnDepositSettlementPersistence(ps()),
    );
  const buildMatrixAuth = () =>
    new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps()));
  const buildWorkContext = (
    roleKey: 'FRONT_OFFICE' | 'FINANZAS' | 'GERENCIA' | 'PLATFORM_ADMIN' = 'FRONT_OFFICE',
  ) =>
    ({
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get(roleKey)!,
        roleName: roleKey,
        roleKey,
      }),
    }) as unknown as WorkContextAuthorizationService;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa Retest QA' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede Retest QA' } });
    await prisma.customer.create({
      data: {
        id: customerId,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Retest QA',
        documentType: 'DNI',
        documentNumber: `R${randomUUID().slice(0, 7)}`,
        nationality: 'PERUANO',
        status: 'VERDE',
        createdBy: UID,
        createdByName: 'Operador Retest QA',
      },
    });
    for (const [id, plate] of [
      [vehicle1Id, `QA1-${vehicle1Id.slice(0, 4)}`],
      [vehicle2Id, `QA2-${vehicle2Id.slice(0, 4)}`],
    ] as const) {
      await prisma.vehicle.create({
        data: {
          id,
          organizationId: org,
          operatingCompanyId: company,
          plate,
          brand: 'Toyota',
          model: 'Hilux QA',
          dailyRate: 300,
          rateNormal: 300,
          fuelPenaltyPerLine: 35,
          fuelMaxLines: 16,
          createdBy: UID,
          createdByName: 'Operador Retest QA',
        },
      });
    }
    await prisma.template.create({
      data: {
        organizationId: org,
        companyId: company,
        type: 'RENTAL_CONTRACT',
        name: 'Plantilla Retest QA',
        version: 1,
        status: 'ACTIVE',
        documentUrl: 'https://storage.test/template-retest.pdf',
        documentFormat: 'PDF',
        effectiveFrom: new Date('2026-01-01'),
        createdBy: UID,
        updatedBy: UID,
      },
    });
  }, 60000);

  afterAll(async () => {
    if (db) await db.stop();
  });

  async function createDriverRentalUpToContracting(vehicleId: string) {
    const rentalRepo = buildRentalRepo();
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());
    const workContext = buildWorkContext('FRONT_OFFICE');
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const clock = new SystemClock();

    const inquiry = await prisma.inquiry.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId,
        channel: 'PRESENCIAL',
        touristUse: true,
        destination: 'Cusco QA',
        estimatedDays: 2,
        status: 'COTIZADA',
        version: 2,
        createdBy: UID,
      },
    });
    await prisma.quotation.create({
      data: {
        inquiryId: inquiry.id,
        operatingCompanyId: company,
        vehicleId,
        rateCardVersionId: 'RC-QA',
        destination: 'Cusco QA',
        estimatedDays: 2,
        amount: '600.00',
        currency: 'PEN',
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    const startAt = new Date('2026-12-10T10:00:00.000Z');
    const expectedEndAt = new Date('2026-12-12T10:00:00.000Z');
    const created = await new CreateRentalHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, clock),
      clock,
      new VehicleOperationalAvailabilityService(ps(), clock),
    ).execute(
      new CreateRentalCommand(
        UID,
        company,
        branch,
        customerId,
        vehicleId,
        'NORMAL',
        startAt,
        expectedEndAt,
        inquiry.id,
        undefined,
        true, // withCompanyDriver
      ),
    );

    const validated = await new ValidateDocumentsHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
    ).execute(
      new ValidateDocumentsCommand(created.id, UID, company, branch, created.version, {
        identityDocumentValid: true,
        driverLicenseValid: true,
        addressOrStayProofValid: true,
      }),
    );

    const evidenceRepo = new PrismaRentalEvidenceRepository(ps());
    await evidenceRepo.record({
      rentalId: created.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'VIDEO',
      zone: 'ALCOHOL_TEST',
      objectUrl: 'https://storage.googleapis.com/kairos-test/alcohol-qa.mp4',
      uploadedBy: UID,
    });
    await evidenceRepo.record({
      rentalId: created.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      type: 'PHOTO',
      zone: 'MTC',
      objectUrl: 'https://storage.googleapis.com/kairos-test/mtc-qa.jpg',
      uploadedBy: UID,
    });

    const alcoholed = await new RegisterAlcoholTestHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      evidenceRepo,
    ).execute(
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
      objectUrl: 'https://storage.googleapis.com/kairos-test/biometric-sheet-qa.jpg',
      uploadedBy: UID,
    });

    const evaluated = await new EvaluateNotaryHandler(
      rentalRepo,
      workContext,
      matrixAuth,
      txManager,
      audit,
      outbox,
      evidenceRepo,
    ).execute(
      new EvaluateNotaryCommand(
        alcoholed.id,
        UID,
        company,
        branch,
        alcoholed.version,
        true,
        false,
        undefined,
        'NOTARY',
        undefined,
        undefined,
        undefined,
        NOTARY_OPEN_AT,
      ),
    );

    return evaluated.rental;
  }

  it('H-P1 + H-P1b: formalizar con conductor de la empresa crea 1 pago de alquiler con desglose (600 + 160 = 760), 0 garantías, es idempotente y ampliación recalcula SERVICIO_CONDUCTOR', async () => {
    const rental = await createDriverRentalUpToContracting(vehicle1Id);
    const rentalRepo = buildRentalRepo();
    const audit = new PrismaAuditEventRepository(ps());
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());

    const voucherId = randomUUID();
    await prisma.rentalDocument.create({
      data: {
        id: voucherId,
        rentalId: rental.id,
        documentType: 'PAYMENT_VOUCHER',
        objectUrl: 'https://storage.googleapis.com/kairos-test/vouchers/qa-cond-alq-1003.jpg',
      },
    });

    const formalizeHandler = new FormalizeContractHandler(
      rentalRepo,
      new ContractTemplateResolver(new PrismaTemplateRepository(ps())),
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
    );

    // H-P1b: si intenta formalizar solo por S/ 600 (sin sumar el servicio de conductor S/ 160), rechaza con 422
    await expect(
      formalizeHandler.execute(
        new FormalizeContractCommand(
          rental.id,
          UID,
          company,
          branch,
          rental.version,
          'fingerprint-qa-1',
          undefined,
          'PEN',
          undefined,
          { holderType: 'NATURAL', withCompanyDriver: true },
          undefined,
          true,
          {
            method: 'TRANSFERENCIA',
            amount: '600.00',
            operationNumber: 'QA-COND-ALQ-SHORT',
            payerName: 'Cliente Retest QA',
            payerDocumentNumber: '44556677',
            voucherDocumentId: voucherId,
          },
          undefined,
          '80.00',
        ),
      ),
    ).rejects.toThrow();

    const formalized = await formalizeHandler.execute(
      new FormalizeContractCommand(
        rental.id,
        UID,
        company,
        branch,
        rental.version,
        'fingerprint-qa-1',
        undefined, // depositAmount (sin garantía)
        'PEN',
        undefined, // signatureData
        { holderType: 'NATURAL', withCompanyDriver: true }, // contractVariant
        undefined, // payment
        true, // fingerprintTaken
        {
          method: 'TRANSFERENCIA',
          amount: '760.00',
          operationNumber: 'QA-COND-ALQ-1003',
          payerName: 'Cliente Retest QA',
          payerDocumentNumber: '44556677',
          voucherDocumentId: voucherId,
        }, // rentPayment
        undefined, // guaranteePayment
        '80.00', // companyDriverDailyRate
      ),
    );

    expect(formalized.status).toBe('PENDING_DELIVERY');

    // 1. Verifica BD: 1 pago PAID por S/ 760 con breakdownLines, 0 garantías, 1 línea SERVICIO_CONDUCTOR
    const payments = await prisma.rentalPayment.findMany({ where: { rentalId: rental.id } });
    const deposits = await prisma.rentalDeposit.findMany({ where: { rentalId: rental.id } });
    const chargeLines = await prisma.rentalChargeLine.findMany({ where: { rentalId: rental.id } });

    expect(payments).toHaveLength(1);
    expect(Number(payments[0].amount)).toBe(760);
    expect(payments[0].operationNumber).toBe('QA-COND-ALQ-1003');
    expect(payments[0].voucherDocumentId).toBe(voucherId);
    expect(Array.isArray(payments[0].breakdownLines)).toBe(true);
    expect(deposits).toHaveLength(0);
    expect(chargeLines).toHaveLength(1);
    expect(chargeLines[0].concept).toBe('SERVICIO_CONDUCTOR');
    expect(Number(chargeLines[0].dailyRate)).toBe(80);
    expect(chargeLines[0].days).toBe(2);
    expect(Number(chargeLines[0].subtotal)).toBe(160);

    // 2. Idempotencia de persistencia ante reintento con el mismo voucher: NO duplica el pago
    await rentalRepo.formalizeContract({
      rentalId: rental.id,
      scope: { organizationId: org, operatingCompanyId: company, branchId: branch },
      expectedVersion: formalized.version,
      updatedBy: UID,
      depositRequired: false,
      depositAmount: '0.00',
      depositAmountToCollect: '0.00',
      reservationCreditAmount: '0.00',
      reservationCreditExcess: '0.00',
      depositCurrency: 'PEN',
      documentRef: 'fingerprint-qa-1',
      fingerprintTaken: true,
      contractVariant: 'NATURAL_WITH_DRIVER',
      rentPayment: {
        method: 'TRANSFERENCIA',
        amount: '760.00',
        operationNumber: 'QA-COND-ALQ-1003',
        payerName: 'Cliente Retest QA',
        payerDocumentNumber: '44556677',
        voucherDocumentId: voucherId,
      },
      breakdownLines: payments[0].breakdownLines as never,
      companyDriverCharge: { dailyRate: '80.00', days: 2, subtotal: '160.00', currency: 'PEN' },
    });
    const paymentsAfterRetry = await prisma.rentalPayment.findMany({ where: { rentalId: rental.id } });
    expect(paymentsAfterRetry).toHaveLength(1);

    // 3. Expediente: Comprobante de pago del alquiler PRESENT, garantía NOT_APPLICABLE, desglose visible
    const file = await new GetRentalFileHandler(
      ps(),
      buildWorkContext('PLATFORM_ADMIN'),
      buildMatrixAuth(),
      audit,
    ).execute(new GetRentalFileQuery(rental.id, company, branch, UID));

    expect(file.completeness.items.find((d) => d.key === 'RENTAL_PAYMENT_VOUCHER')?.status).toBe('PRESENT');
    expect(file.completeness.items.find((d) => d.key === 'DEPOSIT_PAYMENT_VOUCHER')?.status).toBe('NOT_APPLICABLE');
    expect(file.payments.rental.amount).toBe(760);
    expect(file.payments.rental.summaryText).toContain('Alquiler S/ 600.00');
    expect(file.payments.rental.summaryText).toContain('Servicio de conductor S/ 160.00 (S/ 80.00 × 2 días)');

    // 4. Pagos recibidos: aparece el movimiento RENT con sus líneas de desglose
    const movementRepo = new PrismaPaymentMovementRepository(ps());
    const movements = await movementRepo.list(
      { organizationId: org, companyId: company, branchId: branch },
      { source: 'RENT', limit: 20, offset: 0 },
    );
    const rentRow = movements.data.find((m) => m.rentalId === rental.id);
    expect(rentRow).toBeDefined();
    expect(rentRow?.amount).toBe(760);
    expect(rentRow?.operationNumber).toBe('QA-COND-ALQ-1003');
    expect(rentRow?.lines?.map((l) => l.concepto)).toEqual(['ALQUILER', 'SERVICIO_CONDUCTOR']);

    // 5. Ampliación de alquiler (+2 días = 4 días totales) recalcula SERVICIO_CONDUCTOR a S/ 320 y deja auditoría
    await prisma.rental.update({
      where: { id: rental.id },
      data: { status: 'EXTENSION_PENDING' },
    });
    await prisma.rentalExtension.create({
      data: {
        rentalId: rental.id,
        requestedEndAt: new Date('2026-12-14T10:00:00.000Z'),
        reason: 'Ampliación QA de prueba',
        status: 'PENDING',
      },
    });
    const refreshed = await prisma.rental.findUniqueOrThrow({ where: { id: rental.id } });
    await new AuthorizeExtensionHandler(
      rentalRepo,
      buildWorkContext('GERENCIA'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
    ).execute(new AuthorizeExtensionCommand(rental.id, UID, company, branch, refreshed.version));

    const updatedLine = await prisma.rentalChargeLine.findUniqueOrThrow({
      where: { rentalId_concept: { rentalId: rental.id, concept: 'SERVICIO_CONDUCTOR' } },
    });
    expect(updatedLine.days).toBe(4);
    expect(Number(updatedLine.subtotal)).toBe(320);

    const recalcAudit = await prisma.auditEvent.findFirst({
      where: { entityId: rental.id, action: 'COMPANY_DRIVER_LINE_RECALCULATED' },
    });
    expect(recalcAudit).not.toBeNull();
  }, 60000);

  it('H-D2 + H-D3 + H-N21: devolución sin garantía crea cargo aparte (S/ 70) visible en Pagos; devolución con tercero sin notificación marca pendiente por defecto y bloquea si el parámetro está activo', async () => {
    const rental = await createDriverRentalUpToContracting(vehicle2Id);
    // Pasar alquiler a ACTIVE (sin garantía — variante con conductor de la empresa)
    await prisma.rental.update({
      where: { id: rental.id },
      data: { status: 'ACTIVE' },
    });
    await prisma.rentalContract.create({
      data: {
        rentalId: rental.id,
        correlativeNumber: `QA-COND-${rental.id.slice(0, 6)}`,
        contractVariant: 'NATURAL_WITH_DRIVER',
        depositRequired: false,
        documentRef: 'doc-ref-qa-2',
        formalizedBy: UID,
      },
    });

    const returnId = randomUUID();
    const receivedAt = new Date('2026-12-12T10:00:00.000Z');
    await prisma.rentalReturn.create({
      data: {
        id: returnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId: rental.id,
        vehicleId: vehicle2Id,
        customerId,
        status: 'SIN_DANOS',
        custodyHolder: 'VELOXRENT',
        customerPresent: false,
        returnIdentityMatchesHolder: false,
        scheduledAt: receivedAt,
        receivedAt,
        fuelPenaltyAmount: 70,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    const returnRepo = buildReturnRepo();
    const rentalRepo = buildRentalRepo();
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());
    const clock = new SystemClock();

    // H-D2: close-financial sin garantía -> retenidoDeGarantia=0 y persiste return_pending_charges por S/ 70
    const afterCloseFinancial = await new CloseFinancialHandler(
      new ReturnAccessService(buildWorkContext('FINANZAS'), matrixAuth),
      returnRepo,
      rentalRepo,
      new PrismaReturnDepositSettlementPersistence(ps()),
      txManager,
      audit,
      outbox,
      new PrismaReturnOpenIncidentsPersistence(ps()),
      undefined,
      new DepositReviewService(ps()),
    ).execute(
      new CloseFinancialCommand(returnId, UID, company, branch, 1, 0, 0, 'Cierre sin garantía QA'),
    );

    expect(afterCloseFinancial.status).toBe('CIERRE_FINANCIERO');
    expect(afterCloseFinancial.depositRequired).toBe(false);
    expect(afterCloseFinancial.pendingCharges).toHaveLength(1);
    expect(afterCloseFinancial.pendingCharges[0]).toMatchObject({
      concept: 'MULTA_COMBUSTIBLE',
      amount: 70,
      status: 'PENDING',
    });

    // Verificar en Pagos y garantías (ListPendingChargesHandler) + H-N21 gating por rol
    const pendingFinanzas = await new ListPendingChargesHandler(
      new PaymentAccessService(buildWorkContext('FINANZAS'), matrixAuth),
      ps(),
      matrixAuth,
    ).execute(new ListPendingChargesQuery(UID, company, branch, 'PENDING', 20, 0));
    const chargeFinanzas = pendingFinanzas.data.find((c) => c.returnId === returnId);
    expect(chargeFinanzas).toBeDefined();
    expect(chargeFinanzas?.monto).toBe(70);
    expect(chargeFinanzas?.registradoPor).toBeUndefined();

    const pendingGerencia = await new ListPendingChargesHandler(
      new PaymentAccessService(buildWorkContext('GERENCIA'), matrixAuth),
      ps(),
      matrixAuth,
    ).execute(new ListPendingChargesQuery(UID, company, branch, 'PENDING', 20, 0));
    const chargeGerencia = pendingGerencia.data.find((c) => c.returnId === returnId);
    expect(chargeGerencia?.registradoPor).toBeDefined();
    expect(chargeGerencia?.registradoPor?.id).toBe(UID);

    // H-D3: con DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION=true bloquea cierre sin notificación al titular
    const prevEnv = process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
    const closeReturnHandler = new CloseReturnHandler(
      new ReturnAccessService(buildWorkContext('GERENCIA'), matrixAuth),
      returnRepo,
      rentalRepo,
      new PrismaFleetVehicleRepository(ps()),
      txManager,
      clock,
      audit,
      outbox,
      new PrismaReturnOpenIncidentsPersistence(ps()),
      { releaseRentalCommitment: async () => undefined },
    );

    try {
      process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION = 'true';
      await expect(
        closeReturnHandler.execute(
          new CloseReturnCommand(returnId, UID, company, branch, afterCloseFinancial.version),
        ),
      ).rejects.toBeInstanceOf(HolderNotificationRequiredError);

      // Por defecto (false / unset): permite cerrar y deja notificacionTitularPendiente = true
      delete process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
      const closed = await closeReturnHandler.execute(
        new CloseReturnCommand(returnId, UID, company, branch, afterCloseFinancial.version),
      );
      expect(closed.status).toBe('CERRADA');
      expect(closed.holderNotificationSent).toBe(false);
      expect(closed.customerPresent).toBe(false);
      expect(toReturnResponse(closed).notificacionTitularPendiente).toBe(true);
      expect(toReturnResponse(closed).retenidoDeGarantia).toBe(0);
      expect(toReturnResponse(closed).cargosAparte).toHaveLength(1);
    } finally {
      if (prevEnv === undefined) delete process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
      else process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION = prevEnv;
    }
  }, 60000);

  it('H-D4 (Postgres real): documento de responsabilidad opcional para titular, obligatorio para tercero y exigible con DEVOLUCION_RESPONSABILIDAD_SIEMPRE=true', async () => {
    const returnRepo = buildReturnRepo();
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());
    const clock = new SystemClock();

    const createReturnWithFullEvidence = async (isHolder: boolean) => {
      const rentalId = randomUUID();
      const now = new Date('2026-12-10T10:00:00.000Z');
      await prisma.rental.create({
        data: {
          id: rentalId,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          vehicleId: vehicle1Id,
          customerId,
          status: 'ACTIVE',
          planCode: 'DAILY',
          startAt: now,
          expectedEndAt: new Date('2026-12-12T10:00:00.000Z'),
          createdBy: UID,
          updatedBy: UID,
        },
      });
      const retId = randomUUID();
      await prisma.rentalReturn.create({
        data: {
          id: retId,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          rentalId,
          vehicleId: vehicle1Id,
          customerId,
          status: 'INSPECCION',
          custodyHolder: 'VELOXRENT',
          customerPresent: isHolder,
          returnIdentityMatchesHolder: isHolder,
          scheduledAt: new Date('2026-12-12T10:00:00.000Z'),
          receivedAt: new Date('2026-12-12T10:00:00.000Z'),
          createdBy: UID,
          updatedBy: UID,
        },
      });
      // 35 fotos + 3 videos de checklist
      const zones = ['FRONTAL', 'LATERAL_IZQ', 'LATERAL_DER', 'POSTERIOR', 'INTERIOR'];
      const evidenceRows = [
        ...Array.from({ length: 35 }, (_, i) => ({
          id: randomUUID(),
          returnId: retId,
          organizationId: org,
          operatingCompanyId: company,
          type: 'PHOTO' as const,
          zone: zones[i % zones.length],
          objectUrl: `https://storage.googleapis.com/kairos-test/hd4-${retId}-p-${i}.jpg`,
          uploadedBy: UID,
        })),
        ...Array.from({ length: 3 }, (_, i) => ({
          id: randomUUID(),
          returnId: retId,
          organizationId: org,
          operatingCompanyId: company,
          type: 'VIDEO' as const,
          zone: zones[i % zones.length],
          objectUrl: `https://storage.googleapis.com/kairos-test/hd4-${retId}-v-${i}.mp4`,
          durationSeconds: 310,
          uploadedBy: UID,
        })),
      ];
      await prisma.returnEvidence.createMany({ data: evidenceRows });
      return retId;
    };

    const handler = new CompleteInspectionHandler(
      new ReturnAccessService(buildWorkContext('CAMPO'), matrixAuth),
      returnRepo,
      txManager,
      clock,
      audit,
      outbox,
    );

    const prevEnv = process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;
    try {
      delete process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;

      // 1. Titular sin documento -> pasa sin bloquear y responsabilidadRequerida = false
      const titularRetId = await createReturnWithFullEvidence(true);
      const titularBefore = await returnRepo.findById(titularRetId, {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
      });
      expect(toReturnResponse(titularBefore!).responsabilidadRequerida).toBe(false);

      const titularCompleted = await handler.execute(
        new CompleteInspectionCommand(titularRetId, UID, company, branch, titularBefore!.version, false),
      );
      expect(titularCompleted.status).toBe('SIN_DANOS');
      expect(titularCompleted.responsibilitySignerName).toBeNull();

      // 2. Tercero sin documento -> 422 MISSING_RESPONSIBILITY_DOCUMENT y responsabilidadRequerida = true
      const thirdPartyRetId = await createReturnWithFullEvidence(false);
      const thirdPartyBefore = await returnRepo.findById(thirdPartyRetId, {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
      });
      expect(toReturnResponse(thirdPartyBefore!).responsabilidadRequerida).toBe(true);
      await expect(
        handler.execute(
          new CompleteInspectionCommand(thirdPartyRetId, UID, company, branch, thirdPartyBefore!.version, false),
        ),
      ).rejects.toBeInstanceOf(MissingResponsibilityDocumentError);

      // 3. Titular con DEVOLUCION_RESPONSABILIDAD_SIEMPRE=true -> 422 MISSING_RESPONSIBILITY_DOCUMENT
      const titularFlagRetId = await createReturnWithFullEvidence(true);
      process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE = 'true';
      const flagBefore = await returnRepo.findById(titularFlagRetId, {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
      });
      expect(toReturnResponse(flagBefore!).responsabilidadRequerida).toBe(true);
      await expect(
        handler.execute(
          new CompleteInspectionCommand(titularFlagRetId, UID, company, branch, flagBefore!.version, false),
        ),
      ).rejects.toBeInstanceOf(MissingResponsibilityDocumentError);
    } finally {
      if (prevEnv === undefined) delete process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;
      else process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE = prevEnv;
    }
  }, 60000);

  it('H-D5 + Punto 3 (Postgres real): garantía S/ 800 vs daño S/ 900 + combustible S/ 70 = S/ 970 -> retiene 800, devuelve 0, persiste cargo pendiente idempotente S/ 170 visible en cierre, expediente y Pagos', async () => {
    const rentalId = randomUUID();
    const returnId = randomUUID();
    const startAt = new Date('2026-12-10T10:00:00.000Z');
    const scheduledAt = new Date('2026-12-12T10:00:00.000Z');

    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        vehicleId: vehicle2Id,
        customerId,
        status: 'ACTIVE',
        planCode: 'DAILY',
        startAt,
        expectedEndAt: scheduledAt,
        createdBy: UID,
        updatedBy: UID,
      },
    });
    await prisma.rentalContract.create({
      data: {
        rentalId,
        correlativeNumber: `QA-HD5-${rentalId.slice(0, 6)}`,
        contractVariant: 'NATURAL',
        depositRequired: true,
        documentRef: 'doc-ref-hd5',
        formalizedBy: UID,
      },
    });
    await prisma.rentalDeposit.create({
      data: {
        rentalId,
        originalAmount: 800,
        reservationCreditAmount: 300,
        paymentAmount: 500,
        currency: 'PEN',
        status: 'HELD',
        paymentMethod: 'TRANSFERENCIA',
        paymentOperationNumber: 'OP-HD5-800',
      },
    });
    await prisma.rentalReturn.create({
      data: {
        id: returnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId,
        vehicleId: vehicle2Id,
        customerId,
        status: 'CON_DANOS',
        custodyHolder: 'VELOXRENT',
        customerPresent: true,
        returnIdentityMatchesHolder: true,
        scheduledAt,
        receivedAt: scheduledAt,
        inspectedAt: scheduledAt,
        inspectedBy: UID,
        fuelPenaltyAmount: 70,
        mechanicReportAccepted: true,
        mechanicReportAcceptedAt: scheduledAt,
        mechanicReportAcceptedBy: UID,
        createdBy: UID,
        updatedBy: UID,
      },
    });
    await prisma.returnDamage.create({
      data: {
        id: randomUUID(),
        returnId,
        damagedZone: 'FRONTAL',
        origin: 'TECHNICAL',
        severity: 'GRAVE',
        externalReportReference: 'MOTRIX-QA-900',
        description: 'Daño grave técnico QA',
        estimatedAmount: 900,
      },
    });

    const returnRepo = buildReturnRepo();
    const rentalRepo = buildRentalRepo();
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());
    const clock = new SystemClock();

    // Antes del cierre financiero: resolucionGarantia ya indica RETENER_TODO y saldoPendienteCobro = 170
    const beforeSettlement = await returnRepo.findById(returnId, {
      organizationId: org,
      operatingCompanyId: company,
      branchId: branch,
    });
    const beforeDto = toReturnResponse(beforeSettlement!);
    expect(beforeDto.resolucionGarantia).toBe('RETENER_TODO');
    expect(beforeDto.saldoPendienteCobro).toEqual({ monto: 170, moneda: 'PEN' });

    // Cierre financiero: retiene 800, devuelve 0 -> persiste 1 cargo pendiente por S/ 170
    const afterFinancial = await new CloseFinancialHandler(
      new ReturnAccessService(buildWorkContext('FINANZAS'), matrixAuth),
      returnRepo,
      rentalRepo,
      new PrismaReturnDepositSettlementPersistence(ps()),
      txManager,
      audit,
      outbox,
      new PrismaReturnOpenIncidentsPersistence(ps()),
    ).execute(new CloseFinancialCommand(returnId, UID, company, branch, beforeSettlement!.version, 0, 800, 'Excedente QA'));

    const financialDto = toReturnResponse(afterFinancial);
    expect(financialDto.retainedAmount).toBe(800);
    expect(financialDto.refundedAmount).toBe(0);
    expect(financialDto.saldoPendienteCobro).toEqual({ monto: 170, moneda: 'PEN' });
    expect(financialDto.resolucionGarantia).toBe('RETENER_TODO');
    expect(financialDto.cargosAparte).toHaveLength(1);
    expect(financialDto.cargosAparte[0]).toMatchObject({
      concepto: 'EXCEDENTE_GARANTIA',
      descripcion: 'Saldo por daños y multas que excede la garantía',
      monto: 170,
      estado: 'PENDING',
    });

    // Idempotencia: reintentar upsertPendingCharges NO duplica la fila
    await returnRepo.upsertPendingCharges([
      {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        returnId,
        rentalId,
        customerId,
        concept: 'EXCEDENTE_GARANTIA',
        description: 'Saldo por daños y multas que excede la garantía',
        amount: 170,
        currency: 'PEN',
        createdBy: UID,
      },
    ]);
    const rowsInDb = await prisma.returnPendingCharge.findMany({ where: { returnId } });
    expect(rowsInDb).toHaveLength(1);
    expect(Number(rowsInDb[0].amount)).toBe(170);

    // Archivar expediente (CloseReturnHandler)
    const closed = await new CloseReturnHandler(
      new ReturnAccessService(buildWorkContext('GERENCIA'), matrixAuth),
      returnRepo,
      rentalRepo,
      new PrismaFleetVehicleRepository(ps()),
      txManager,
      clock,
      audit,
      outbox,
      new PrismaReturnOpenIncidentsPersistence(ps()),
      { releaseRentalCommitment: async () => undefined },
    ).execute(new CloseReturnCommand(returnId, UID, company, branch, afterFinancial.version));
    expect(closed.status).toBe('CERRADA');

    // Visible en GET /payments/pending-charges
    const pendingRes = await new ListPendingChargesHandler(
      new PaymentAccessService(buildWorkContext('GERENCIA'), matrixAuth),
      ps(),
      matrixAuth,
    ).execute(new ListPendingChargesQuery(UID, company, branch, 'PENDING', 20, 0));
    const excCharge = pendingRes.data.find((c) => c.returnId === returnId && c.concepto === 'EXCEDENTE_GARANTIA');
    expect(excCharge).toBeDefined();
    expect(excCharge?.monto).toBe(170);

    // Visible en GET /rentals/:id/file (expediente)
    const file = await new GetRentalFileHandler(
      ps(),
      buildWorkContext('PLATFORM_ADMIN'),
      matrixAuth,
      audit,
    ).execute(new GetRentalFileQuery(rentalId, company, branch, UID));
    expect(file.returnClosure?.retainedAmount).toBe(800);
    expect(file.returnClosure?.refundedAmount).toBe(0);
    expect(file.returnClosure?.saldoPendienteCobro).toEqual({ monto: 170, moneda: 'PEN' });
    expect(file.returnClosure?.resolucionGarantia).toBe('RETENER_TODO');
    expect(file.returnClosure?.cargosAparte).toHaveLength(1);
    expect(file.returnClosure?.cargosAparte?.[0]).toMatchObject({
      concepto: 'EXCEDENTE_GARANTIA',
      monto: 170,
    });
  }, 60000);

  it('C3 (Postgres real): alta directa y registro rápido de cliente persisten createdBy y createdByName', async () => {
    const matrixAuth = buildMatrixAuth();
    const customerRepo = new PrismaCustomerRepository(ps());
    const nameResolver = { resolveName: async () => 'Operador QA Retest' } as any;

    // 1. Alta directa (CreateCustomerHandler)
    const createdDirect = await new CreateCustomerHandler(
      customerRepo,
      new CustomerAccessService(buildWorkContext('FRONT_OFFICE'), matrixAuth),
      nameResolver,
    ).execute(
      new CreateCustomerCommand(
        UID,
        company,
        branch,
        'Cliente Alta Directa QA',
        'DNI',
        '76543211',
        'PERUANO',
        null,
        null,
        null,
        null,
      ),
    );
    const rowDirect = await prisma.customer.findUniqueOrThrow({ where: { id: createdDirect.id } });
    expect(rowDirect.createdBy).toBe(UID);
    expect(rowDirect.createdByName).toBe('Operador QA Retest');

    // 2. Registro rápido desde consulta SOLO_PRECIO (CompleteQuickInquiryHandler)
    const quickInquiryId = randomUUID();
    await prisma.inquiry.create({
      data: {
        id: quickInquiryId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        channel: 'WHATSAPP',
        status: 'SOLO_PRECIO',
        touristUse: true,
        contactName: 'Cliente Rápido QA',
        contactPhone: '+51999111222',
        inquiryDetails: 'Consulta rápida QA',
        createdBy: UID,
        createdByName: 'Operador QA Retest',
      },
    });
    const completed = await new CompleteQuickInquiryHandler(
      new PrismaInquiryRepository(ps()),
      buildWorkContext('FRONT_OFFICE'),
      matrixAuth,
      new SystemClock(),
      nameResolver,
    ).execute(
      new CompleteQuickInquiryCommand(
        UID,
        company,
        branch,
        quickInquiryId,
        1,
        { destination: 'Cusco', estimatedDays: 2 },
        undefined,
        {
          fullName: 'Cliente Rápido QA',
          documentType: 'DNI',
          documentNumber: '76543222',
          nationality: 'PERUANO',
        },
      ),
    );
    expect(completed.customerId).toBeTruthy();
    const rowQuick = await prisma.customer.findUniqueOrThrow({ where: { id: completed.customerId! } });
    expect(rowQuick.createdBy).toBe(UID);
    expect(rowQuick.createdByName).toBe('Operador QA Retest');
  }, 60000);

  it('Flota sin monto de reserva por vehículo (Postgres real): crea unidad sin monto de reserva, reserva toma el valor del parámetro global (S/ 350) y F-01 rechaza garantía menor', async () => {
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());
    const clock = new SystemClock();
    const fleetRepo = new PrismaFleetVehicleRepository(ps());
    const inquiryRepo = new PrismaInquiryRepository(ps());
    const reservationRepo = new PrismaReservationRepository(ps());
    const depositPolicyRepo = new PrismaReservationDepositPolicyRepository(ps());

    // 1. Fijar el parámetro único del sistema (RESERVA_MONTO) en S/ 350.00
    const policy = await depositPolicyRepo.createVersion({
      organizationId: org,
      amount: '350.00',
      currency: 'PEN',
      createdBy: UID,
    });
    expect(Number(policy.amount)).toBe(350);

    // 2. Crear vehículo en Flota SIN monto de reserva (solo garantía S/ 500)
    const createVehicleHandler = new CreateVehicleHandler(
      fleetRepo,
      new FleetAccessService(buildWorkContext('GERENCIA'), matrixAuth),
      audit,
    );
    const vehicleOk = await createVehicleHandler.execute(
      new CreateVehicleCommand(
        UID,
        company,
        branch,
        'QAR-350',
        'Toyota',
        'Yaris QA',
        5,
        2025,
        'Blanco',
        'SEDAN',
        'AVAILABLE',
        200,
        undefined,
        branch,
        500, // depositMinimum (garantía >= 350)
        18,
        false,
        200,
        230,
        280,
        35,
        16,
      ),
    );
    expect(vehicleOk.depositMinimum).toBe(500);
    expect('reservationAmount' in vehicleOk).toBe(false);
    expect('reservationDeposit' in vehicleOk).toBe(false);

    // 3. Crear consulta cotizada para vehicleOk y convertir a reserva
    const rateCardId = randomUUID();
    const futureStart = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const validUntil = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const inqOkId = randomUUID();
    await prisma.inquiry.create({
      data: {
        id: inqOkId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'COTIZADA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        travelStartDate: futureStart,
        createdBy: UID,
        quotations: {
          create: {
            id: randomUUID(),
            vehicleId: vehicleOk.id,
            rateCardVersionId: rateCardId,
            destination: 'Paracas QA',
            estimatedDays: 2,
            amount: 400,
            currency: 'PEN',
            validUntil,
          },
        },
      },
    });

    const convertHandler = new ConvertToReservationHandler(
      inquiryRepo,
      reservationRepo,
      buildWorkContext('FRONT_OFFICE'),
      audit,
      outbox,
      txManager,
      new ProvisionalQuotingGuard(
        { productionReady: true } as any,
        { production: false, allowProvisional: true },
      ),
      clock,
      depositPolicyRepo,
      matrixAuth,
      new VehicleOperationalAvailabilityService(ps(), clock),
    );
    const converted = await convertHandler.execute(
      new ConvertToReservationCommand(inqOkId, UID, company, branch, 1, 'PRESENCIAL', futureStart),
    );
    expect(Number(converted.reservation.requiredPaymentAmount)).toBe(350);
    const reservationRow = await prisma.reservation.findUniqueOrThrow({ where: { id: converted.reservation.id } });
    expect(Number(reservationRow.requiredPaymentAmount)).toBe(350);

    // 4. Regla F-01: vehículo con garantía S/ 250 (< parámetro S/ 350) -> 422 RESERVATION_EXCEEDS_GUARANTEE
    const vehicleLow = await createVehicleHandler.execute(
      new CreateVehicleCommand(
        UID,
        company,
        branch,
        'QAR-250',
        'Suzuki',
        'Alto QA',
        4,
        2025,
        'Gris',
        'COMPACTO',
        'AVAILABLE',
        150,
        undefined,
        branch,
        250, // depositMinimum < 350
        16,
        false,
        150,
        180,
        210,
        30,
        12,
      ),
    );
    const inqLowId = randomUUID();
    await prisma.inquiry.create({
      data: {
        id: inqLowId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'COTIZADA',
        destination: 'Ica QA',
        estimatedDays: 2,
        travelStartDate: futureStart,
        createdBy: UID,
        quotations: {
          create: {
            id: randomUUID(),
            vehicleId: vehicleLow.id,
            rateCardVersionId: rateCardId,
            destination: 'Ica QA',
            estimatedDays: 2,
            amount: 300,
            currency: 'PEN',
            validUntil,
          },
        },
      },
    });
    await expect(
      convertHandler.execute(
        new ConvertToReservationCommand(inqLowId, UID, company, branch, 1, 'PRESENCIAL', futureStart),
      ),
    ).rejects.toBeInstanceOf(ReservationExceedsGuaranteeError);
  }, 60000);

  it('Migración 20261210190000_backfill_customer_created_by (Postgres real): (a) no modifica created_by existente, (b) no rellena si hay >1 consulta en ±30s, (c) rellena coincidencia única resolviendo empleado o NULL, (d) idempotente en 2ª ejecución', async () => {
    const migrationPath = join(
      process.cwd(),
      'prisma',
      'migrations',
      '20261210190000_backfill_customer_created_by',
      'migration.sql',
    );
    const rawSql = readFileSync(migrationPath, 'utf8');
    // Verificación estructural: cada UPDATE de la migración exige `created_by` IS NULL
    const statements = rawSql
      .split(';')
      .map((s) =>
        s
          .split('\n')
          .filter((line) => !line.trim().startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((s) => s.length > 0);
    expect(statements.length).toBeGreaterThanOrEqual(2);
    for (const stmt of statements) {
      expect(stmt).toMatch(/c\."created_by"\s+IS\s+NULL/i);
    }

    const runMigration = async (): Promise<number> => {
      let totalAffected = 0;
      for (const stmt of statements) {
        const affected = await prisma.$executeRawUnsafe(stmt);
        totalAffected += Number(affected);
      }
      return totalAffected;
    };

    const empUid = `uid-backfill-emp-${randomUUID().slice(0, 6)}`;
    const auditEmpUid = `uid-backfill-audit-${randomUUID().slice(0, 6)}`;
    const noEmpUid = `uid-backfill-noemp-${randomUUID().slice(0, 6)}`;
    const existingUid = `uid-backfill-existing-${randomUUID().slice(0, 6)}`;
    const existingNoNameUid = `uid-backfill-exist-noname-${randomUUID().slice(0, 6)}`;

    // Crear empleados reales para los UIDs que deben resolver nombre desde `employees`
    for (const [firebaseUid, fullName, docNum] of [
      [empUid, 'Operador Backfill QA', `71${randomUUID().replace(/-/g, '').slice(0, 6)}`],
      [auditEmpUid, 'Auditor Backfill QA', `72${randomUUID().replace(/-/g, '').slice(0, 6)}`],
      [existingNoNameUid, 'No Debe Sobrescribir QA', `73${randomUUID().replace(/-/g, '').slice(0, 6)}`],
    ] as const) {
      await prisma.employee.create({
        data: {
          id: randomUUID(),
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          documentType: 'DNI',
          documentNumber: docNum,
          fullName,
          areaId: 'operaciones',
          areaName: 'Operaciones',
          jobTitle: 'Asesor QA',
          hireDate: new Date('2026-01-10T00:00:00.000Z'),
          firebaseUid,
        },
      });
    }

    const baseTime = new Date('2026-11-28T15:00:00.000Z');
    const sec = (delta: number) => new Date(baseTime.getTime() + delta * 1000);
    const makeDoc = (prefix: string) => `${prefix}${randomUUID().replace(/-/g, '').slice(0, 6)}`;

    // (a1) Cliente con created_by y created_by_name ya definidos (NO debe modificarse)
    const custExisting = randomUUID();
    await prisma.customer.create({
      data: {
        id: custExisting,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Existente QA',
        documentType: 'DNI',
        documentNumber: makeDoc('E1'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: existingUid,
        createdByName: 'Nombre Original QA',
      },
    });
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custExisting,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        createdAt: sec(5),
        createdBy: empUid,
      },
    });
    await prisma.auditEvent.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        actorUserId: auditEmpUid,
        entityType: 'customer',
        entityId: custExisting,
        action: 'CUSTOMER_CREATED',
        createdAt: sec(2),
      },
    });

    // (a2) Cliente con created_by ya definido y created_by_name NULL (tampoco debe tocarse)
    const custExistingNoName = randomUUID();
    await prisma.customer.create({
      data: {
        id: custExistingNoName,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Existente Sin Nombre QA',
        documentType: 'DNI',
        documentNumber: makeDoc('E2'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: existingNoNameUid,
        createdByName: null,
      },
    });

    // (b1) Cliente con DOS consultas candidatas dentro de ±30 s (ambiguo -> NO se rellena)
    const custTwoInquiries = randomUUID();
    await prisma.customer.create({
      data: {
        id: custTwoInquiries,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Ambiguo Dos Consultas QA',
        documentType: 'DNI',
        documentNumber: makeDoc('B1'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custTwoInquiries,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        createdAt: sec(5),
        createdBy: empUid,
      },
    });
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custTwoInquiries,
        channel: 'LLAMADA',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Ica QA',
        estimatedDays: 3,
        createdAt: sec(20),
        createdBy: auditEmpUid,
      },
    });

    // (b2) Cliente con consulta fuera de la ventana ±30 s (+60 s -> NO se rellena)
    const custOutsideWindow = randomUUID();
    await prisma.customer.create({
      data: {
        id: custOutsideWindow,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Fuera Ventana 30s QA',
        documentType: 'DNI',
        documentNumber: makeDoc('B2'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custOutsideWindow,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        createdAt: sec(60),
        createdBy: empUid,
      },
    });

    // (b3) Cliente con DOS eventos de creación en audit_events (ambiguo -> NO se rellena)
    const custTwoAudits = randomUUID();
    await prisma.customer.create({
      data: {
        id: custTwoAudits,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Ambiguo Dos Audit QA',
        documentType: 'DNI',
        documentNumber: makeDoc('B3'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.auditEvent.createMany({
      data: [
        {
          id: randomUUID(),
          organizationId: org,
          actorUserId: empUid,
          entityType: 'customer',
          entityId: custTwoAudits,
          action: 'CUSTOMER_CREATED',
          createdAt: sec(1),
        },
        {
          id: randomUUID(),
          organizationId: org,
          actorUserId: auditEmpUid,
          entityType: 'customer',
          entityId: custTwoAudits,
          action: 'CUSTOMER_CREATED',
          createdAt: sec(3),
        },
      ],
    });

    // (c1) Cliente con UNA sola consulta en ±30 s y actor con empleado -> rellena created_by y created_by_name
    const custUniqueInqWithEmp = randomUUID();
    await prisma.customer.create({
      data: {
        id: custUniqueInqWithEmp,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Unico Consulta Con Empleado QA',
        documentType: 'DNI',
        documentNumber: makeDoc('C1'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custUniqueInqWithEmp,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        createdAt: sec(12),
        createdBy: empUid,
      },
    });
    // Consulta adicional muy posterior (+10 min) fuera de ±30 s no invalida la coincidencia única
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custUniqueInqWithEmp,
        channel: 'WHATSAPP',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Ica QA',
        estimatedDays: 2,
        createdAt: sec(600),
        createdBy: auditEmpUid,
      },
    });

    // (c2) Cliente con UNA sola consulta en ±30 s y actor SIN empleado -> rellena created_by y deja created_by_name NULL
    const custUniqueInqNoEmp = randomUUID();
    await prisma.customer.create({
      data: {
        id: custUniqueInqNoEmp,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Unico Sin Empleado QA',
        documentType: 'DNI',
        documentNumber: makeDoc('C2'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.inquiry.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custUniqueInqNoEmp,
        channel: 'PRESENCIAL',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        createdAt: sec(8),
        createdBy: noEmpUid,
      },
    });

    // (c3) Cliente sin consultas pero con UN único evento de creación en audit_events -> rellena desde audit + employees
    const custUniqueAudit = randomUUID();
    await prisma.customer.create({
      data: {
        id: custUniqueAudit,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Unico Audit QA',
        documentType: 'DNI',
        documentNumber: makeDoc('C3'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseTime,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.auditEvent.createMany({
      data: [
        {
          id: randomUUID(),
          organizationId: org,
          actorUserId: auditEmpUid,
          entityType: 'customer',
          entityId: custUniqueAudit,
          action: 'CUSTOMER_CREATED',
          createdAt: sec(1),
        },
        {
          id: randomUUID(),
          organizationId: org,
          actorUserId: empUid,
          entityType: 'customer',
          entityId: custUniqueAudit,
          action: 'CUSTOMER_UPDATED',
          createdAt: sec(10),
        },
      ],
    });

    const testCustomerIds = [
      custExisting,
      custExistingNoName,
      custTwoInquiries,
      custOutsideWindow,
      custTwoAudits,
      custUniqueInqWithEmp,
      custUniqueInqNoEmp,
      custUniqueAudit,
    ];

    // 1ª ejecución de la migración (verificar por IDs de la prueba, sin depender de conteo global en BD compartida)
    await runMigration();

    const readSnapshot = async () => {
      const rows = await prisma.customer.findMany({
        where: { id: { in: testCustomerIds } },
        select: { id: true, createdBy: true, createdByName: true },
        orderBy: { id: 'asc' },
      });
      return Object.fromEntries(rows.map((r) => [r.id, { createdBy: r.createdBy, createdByName: r.createdByName }]));
    };

    const afterFirst = await readSnapshot();

    // (a) Clientes con created_by ya definido NO se modifican
    expect(afterFirst[custExisting]).toEqual({ createdBy: existingUid, createdByName: 'Nombre Original QA' });
    expect(afterFirst[custExistingNoName]).toEqual({ createdBy: existingNoNameUid, createdByName: null });

    // (b) Ambiguos o fuera de ±30 s NO se rellenan
    expect(afterFirst[custTwoInquiries]).toEqual({ createdBy: null, createdByName: null });
    expect(afterFirst[custOutsideWindow]).toEqual({ createdBy: null, createdByName: null });
    expect(afterFirst[custTwoAudits]).toEqual({ createdBy: null, createdByName: null });

    // (c) Coincidencia única SÍ se rellena; nombre solo si existe empleado, si no NULL
    expect(afterFirst[custUniqueInqWithEmp]).toEqual({ createdBy: empUid, createdByName: 'Operador Backfill QA' });
    expect(afterFirst[custUniqueInqNoEmp]).toEqual({ createdBy: noEmpUid, createdByName: null });
    expect(afterFirst[custUniqueAudit]).toEqual({ createdBy: auditEmpUid, createdByName: 'Auditor Backfill QA' });

    // (d) 2ª ejecución de la migración: deja exactamente los mismos datos en todos los clientes de la prueba
    await runMigration();
    const afterSecond = await readSnapshot();
    expect(afterSecond).toEqual(afterFirst);
  }, 60000);
});
