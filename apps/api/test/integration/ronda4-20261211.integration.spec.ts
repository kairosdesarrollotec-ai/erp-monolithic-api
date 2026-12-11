import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { UnprocessableEntityException } from '@nestjs/common';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { SystemClock } from '../../src/common/application/ports/clock.port';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { UserActorNameResolverService } from '../../src/modules/audit/application/services/user-actor-name-resolver.service';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaTemplateRepository } from '../../src/modules/templates/infrastructure/persistence/prisma-template.repository';
import { ContractTemplateResolver } from '../../src/modules/rentals/application/services/contract-template-resolver';
import { FormalizeContractHandler } from '../../src/modules/rentals/application/commands/formalize-contract.handler';
import { FormalizeContractCommand } from '../../src/modules/rentals/application/commands/formalize-contract.command';
import { SetCompanyDriverDailyRateHandler } from '../../src/modules/rentals/application/commands/set-company-driver-daily-rate.handler';
import { SetCompanyDriverDailyRateCommand } from '../../src/modules/rentals/application/commands/set-company-driver-daily-rate.command';
import { GetRentalHandler } from '../../src/modules/rentals/application/queries/get-rental.handler';
import { GetRentalQuery } from '../../src/modules/rentals/application/queries/get-rental.query';
import { PrintRentalContractHandler } from '../../src/modules/rentals/application/commands/print-rental-contract.handler';
import { PrintRentalContractCommand } from '../../src/modules/rentals/application/commands/print-rental-contract.command';
import { PaymentAccessService } from '../../src/modules/payments/application/services/payment-access.service';
import { PrismaPaymentMovementRepository } from '../../src/modules/payments/infrastructure/persistence/prisma-payment-movement.repository';
import { ListPaymentMovementsHandler } from '../../src/modules/payments/application/queries/list-payment-movements.handler';
import { ListPaymentMovementsQuery } from '../../src/modules/payments/application/queries/list-payment-movements.query';
import { ListPendingChargesHandler } from '../../src/modules/payments/application/queries/list-pending-charges.handler';
import { ListPendingChargesQuery } from '../../src/modules/payments/application/queries/list-pending-charges.query';
import { CollectPendingChargeHandler } from '../../src/modules/payments/application/commands/collect-pending-charge.handler';
import { CollectPendingChargeCommand } from '../../src/modules/payments/application/commands/collect-pending-charge.command';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

describe('Ronda 4 (11-dic-2026) — Integración Postgres real (C1, C2, C3, C5)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customerId = randomUUID();
  const vehicleId = randomUUID();
  const UID = `uid-ronda4-${randomUUID().slice(0, 6)}`;
  let roleIds: Map<string, string>;

  const ps = () => prisma as unknown as PrismaService;
  const buildRentalRepo = () =>
    new PrismaRentalRepository(
      ps(),
      new PrismaRentalExtensionPersistence(ps()),
      new PrismaRentalNotaryContractPersistence(ps()),
    );
  const buildMatrixAuth = () =>
    new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps()));
  const buildWorkContext = (
    roleKey: 'FRONT_OFFICE' | 'FINANZAS' | 'GERENCIA' | 'PLATFORM_ADMIN' = 'GERENCIA',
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

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'QA Empresa Prueba SAC' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Casa' } });
    await prisma.employee.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        documentType: 'DNI',
        documentNumber: `84${randomUUID().replace(/-/g, '').slice(0, 6)}`,
        fullName: 'QA Persona Prueba',
        areaId: 'operaciones',
        areaName: 'Operaciones',
        jobTitle: 'Gerencia QA',
        hireDate: new Date('2026-01-10T00:00:00.000Z'),
        firebaseUid: UID,
      },
    });
    await prisma.customer.create({
      data: {
        id: customerId,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'QA Cliente Ronda4',
        documentType: 'DNI',
        documentNumber: `R4${randomUUID().slice(0, 6)}`,
        nationality: 'PERUANO',
        status: 'VERDE',
        createdBy: UID,
        createdByName: 'QA Persona Prueba',
      },
    });
    await prisma.vehicle.create({
      data: {
        id: vehicleId,
        organizationId: org,
        operatingCompanyId: company,
        plate: `QAB-${vehicleId.slice(0, 3).toUpperCase()}`,
        brand: 'Suzuki',
        model: 'Alto QA',
        dailyRate: 150,
        rateNormal: 150,
        depositMinimum: 400,
        fuelPenaltyPerLine: 35,
        fuelMaxLines: 16,
        createdBy: UID,
        createdByName: 'QA Persona Prueba',
      },
    });
    await prisma.template.create({
      data: {
        organizationId: org,
        companyId: company,
        type: 'RENTAL_CONTRACT',
        name: 'Contrato de alquiler — general',
        version: 1,
        status: 'ACTIVE',
        documentUrl: 'https://storage.googleapis.com/kairos-qa/template-v1.pdf',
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

  it('C1 + C2 (Postgres real): alquiler directo con conductor de empresa (300 + 160 = 460) mantiene desglose tras setCompanyDriverDailyRate en GET /rentals/:id y la impresión asigna correlativo único sin saltos', async () => {
    const rentalRepo = buildRentalRepo();
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const outbox = new PrismaOutboxEventRepository(ps());
    const txManager = new PrismaTransactionManager(ps());
    const templateResolver = new ContractTemplateResolver(new PrismaTemplateRepository(ps()));

    // 1. Consulta con cotización de 2 días + alquiler directo en CONTRACTING (startAt/expectedEndAt = null)
    const inqId = randomUUID();
    await prisma.inquiry.create({
      data: {
        id: inqId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId,
        channel: 'PRESENCIAL',
        touristUse: true,
        status: 'CONVERTIDA',
        destination: 'Paracas QA',
        estimatedDays: 2,
        createdBy: UID,
        quotations: {
          create: {
            id: randomUUID(),
            vehicleId,
            rateCardVersionId: randomUUID(),
            destination: 'Paracas QA',
            estimatedDays: 2,
            amount: 300,
            currency: 'PEN',
            validUntil: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        },
      },
    });

    const rentalId = randomUUID();
    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        inquiryId: inqId,
        customerId,
        vehicleId,
        planCode: 'NORMAL',
        status: 'CONTRACTING',
        startAt: null,
        expectedEndAt: null,
        createdBy: UID,
        createdByName: 'QA Persona Prueba',
        updatedBy: UID,
        version: 2,
        notaryEvaluation: {
          create: {
            id: randomUUID(),
            identityMode: 'RENIEC',
            biometricVerified: true,
            result: 'DOUBLE_DEPOSIT',
            reason: 'Verificado QA',
            policyVersion: 1,
          },
        },
      },
    });

    const voucherId = randomUUID();
    await prisma.rentalDocument.create({
      data: {
        id: voucherId,
        rentalId,
        documentType: 'PAYMENT_VOUCHER',
        objectUrl: 'https://storage.googleapis.com/kairos-qa/voucher-ronda4-c1.jpg',
      },
    });

    // 2. Formalizar con conductor de la empresa (tarifa S/ 80 x 2 días = S/ 160; alquiler 300; total 460)
    const formalizeHandler = new FormalizeContractHandler(
      rentalRepo,
      templateResolver,
      buildWorkContext('GERENCIA'),
      matrixAuth,
      txManager,
      audit,
      outbox,
    );
    const formalized = await formalizeHandler.execute(
      new FormalizeContractCommand(
        rentalId,
        UID,
        company,
        branch,
        2,
        `CONTRATO-${rentalId.slice(0, 8)}`,
        undefined,
        undefined,
        undefined,
        { holderType: 'NATURAL', withCompanyDriver: true },
        undefined,
        true,
        {
          method: 'TRANSFERENCIA',
          amount: '460.00',
          currency: 'PEN',
          operationNumber: 'OP-R4-C1',
          payerName: 'QA Cliente Ronda4',
          voucherDocumentId: voucherId,
        },
        undefined,
        '80.00',
      ),
    );
    expect(formalized.status).toBe('PENDING_DELIVERY');

    // 3. Llamar también a SetCompanyDriverDailyRateHandler (escenario que antes pisaba subtotal a 0.00)
    const rateHandler = new SetCompanyDriverDailyRateHandler(
      rentalRepo,
      buildWorkContext('GERENCIA'),
      matrixAuth,
      txManager,
      audit,
      outbox,
    );
    const afterRate = await rateHandler.execute(
      new SetCompanyDriverDailyRateCommand(rentalId, UID, company, branch, formalized.version, '80'),
    );
    expect(afterRate.companyDriverCharge?.days).toBe(2);
    expect(afterRate.companyDriverCharge?.total).toBe('160.00');

    // 4. GET /rentals/:id debe devolver ALQUILER (300) + SERVICIO_CONDUCTOR (160) + totalExpected = 460
    const getRentalHandler = new GetRentalHandler(rentalRepo, buildWorkContext('GERENCIA'), matrixAuth);
    const fetched = await getRentalHandler.execute(new GetRentalQuery(rentalId, UID, company, branch));
    expect(fetched.chargeBreakdown?.rentalSubtotal).toBe(300);
    expect(fetched.chargeBreakdown?.companyDriverSubtotal).toBe(160);
    expect(fetched.chargeBreakdown?.totalExpected).toBe(460);
    expect(fetched.chargeBreakdown?.lines.map((l) => l.concepto)).toEqual(['ALQUILER', 'SERVICIO_CONDUCTOR']);
    expect(fetched.chargeBreakdown?.summaryText).toBe(
      'Alquiler S/ 300.00 · Servicio de conductor S/ 160.00 (S/ 80.00 × 2 días) · Total cobrado S/ 460.00',
    );

    // 5. C2: imprimir contrato asigna CASA-000001; segunda impresión es REPRINT y la secuencia queda en 1 (sin saltos)
    const printHandler = new PrintRentalContractHandler(
      ps(),
      buildWorkContext('GERENCIA'),
      matrixAuth,
      audit,
      new SystemClock(),
    );
    const first = await printHandler.execute(new PrintRentalContractCommand(rentalId, UID, company, branch, false));
    expect(first.correlativeNumber).toBe('CASA-000001');
    expect(first.printType).toBe('FIRST_PRINT');

    const second = await printHandler.execute(new PrintRentalContractCommand(rentalId, UID, company, branch, false));
    expect(second.correlativeNumber).toBe('CASA-000001');
    expect(second.printType).toBe('REPRINT');

    const seqRow = await prisma.branchContractSequence.findUniqueOrThrow({
      where: { company_branch_seq_unique: { companyId: company, branchId: branch } },
    });
    expect(seqRow.lastNumber).toBe(1);
  }, 60000);

  it('C3 (Postgres real): migración 20261211120000 rellena solo desde evidencia directa (audit, consulta, reserva, alquiler), deja sin registro al cliente sin evidencia directa (sin usar user_sessions) y es idempotente', async () => {
    const migrationPath = join(
      process.cwd(),
      'prisma',
      'migrations',
      '20261211120000_backfill_customer_created_by_sources',
      'migration.sql',
    );
    const rawSql = readFileSync(migrationPath, 'utf8');
    expect(rawSql).not.toMatch(/user_sessions/i);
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
    expect(statements).toHaveLength(4);
    for (const stmt of statements) {
      expect(stmt).toMatch(/c\."created_by"\s+IS\s+NULL/i);
    }

    const runMigration = async (): Promise<number> => {
      let total = 0;
      for (const stmt of statements) {
        total += Number(await prisma.$executeRawUnsafe(stmt));
      }
      return total;
    };

    const baseT = new Date('2026-12-10T15:00:00.000Z');
    const doc = (p: string) => `${p}${randomUUID().replace(/-/g, '').slice(0, 6)}`;

    // 1) Cliente del 10-dic con consulta creada 20 minutos después -> se rellena desde consulta
    const custFromInq = randomUUID();
    await prisma.customer.create({
      data: {
        id: custFromInq,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'QA Cliente Nuevo 1012',
        documentType: 'DNI',
        documentNumber: doc('C3A'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseT,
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
        customerId: custFromInq,
        channel: 'PRESENCIAL',
        touristUse: true,
        status: 'REGISTRADA',
        destination: 'Lima QA',
        estimatedDays: 2,
        createdAt: new Date(baseT.getTime() + 20 * 60 * 1000),
        createdBy: UID,
      },
    });

    // 2) Cliente del 10-dic vinculado directamente a un alquiler (sin consulta ni audit_event) -> se rellena desde alquiler
    const custFromRental = randomUUID();
    await prisma.customer.create({
      data: {
        id: custFromRental,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'QA Cliente Alquiler 1012',
        documentType: 'DNI',
        documentNumber: doc('C3B'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseT,
        createdBy: null,
        createdByName: null,
      },
    });
    await prisma.rental.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: custFromRental,
        vehicleId,
        planCode: 'NORMAL',
        status: 'ACTIVE',
        createdBy: UID,
        updatedBy: UID,
      },
    });

    // 3) Cliente sin consulta, reserva, alquiler ni audit_event (incluso con sesión activa) -> queda en NULL («Sin registro»)
    const custWithoutDirectEvidence = randomUUID();
    await prisma.customer.create({
      data: {
        id: custWithoutDirectEvidence,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'QA Cliente Sin Evidencia Directa 1012',
        documentType: 'DNI',
        documentNumber: doc('C3C'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseT,
        createdBy: null,
        createdByName: null,
      },
    });

    // 4) Cliente con created_by ya definido -> nunca se sobrescribe
    const custExisting = randomUUID();
    await prisma.customer.create({
      data: {
        id: custExisting,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'QA Cliente Ya Atribuido',
        documentType: 'DNI',
        documentNumber: doc('C3D'),
        nationality: 'PERUANO',
        status: 'VERDE',
        createdAt: baseT,
        createdBy: 'uid-previo-qa',
        createdByName: 'Actor Previo QA',
      },
    });

    const testIds = [custFromInq, custFromRental, custWithoutDirectEvidence, custExisting];
    const readSnapshot = async () => {
      const rows = await prisma.customer.findMany({
        where: { id: { in: testIds } },
        select: { id: true, createdBy: true, createdByName: true },
        orderBy: { id: 'asc' },
      });
      return Object.fromEntries(rows.map((r) => [r.id, { createdBy: r.createdBy, createdByName: r.createdByName }]));
    };

    // 1ª ejecución: verificar únicamente los 4 clientes aislados de esta prueba (sin depender de conteo global en BD compartida)
    await runMigration();
    const afterFirst = await readSnapshot();
    expect(afterFirst[custFromInq]).toEqual({ createdBy: UID, createdByName: 'QA Persona Prueba' });
    expect(afterFirst[custFromRental]).toEqual({ createdBy: UID, createdByName: 'QA Persona Prueba' });
    expect(afterFirst[custWithoutDirectEvidence]).toEqual({ createdBy: null, createdByName: null });
    expect(afterFirst[custExisting]).toEqual({ createdBy: 'uid-previo-qa', createdByName: 'Actor Previo QA' });

    const withoutRecordCount = testIds.filter((id) => afterFirst[id]?.createdBy === null).length;
    expect(withoutRecordCount).toBe(1);

    // Idempotencia: 2ª ejecución deja exactamente el mismo estado en los 4 clientes de la prueba
    await runMigration();
    const afterSecond = await readSnapshot();
    expect(afterSecond).toEqual(afterFirst);
  }, 60000);

  it('C5 (Postgres real): cobrar cargo pendiente rechaza sobrepago, es idempotente y aparece en Pagos recibidos con origen PENDING_CHARGE y actor solo para Gerencia', async () => {
    const matrixAuth = buildMatrixAuth();
    const audit = new PrismaAuditEventRepository(ps());
    const nameResolver = new UserActorNameResolverService(ps());
    const rentalId = randomUUID();
    const returnId = randomUUID();
    const chargeId = randomUUID();
    const voucherId = randomUUID();

    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId,
        vehicleId,
        planCode: 'NORMAL',
        status: 'CLOSED',
        createdBy: UID,
        updatedBy: UID,
      },
    });
    await prisma.rentalReturn.create({
      data: {
        id: returnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId,
        customerId,
        vehicleId,
        status: 'CERRADA',
        scheduledAt: new Date(),
        createdBy: UID,
        updatedBy: UID,
      },
    });
    await prisma.rentalDocument.create({
      data: {
        id: voucherId,
        rentalId,
        documentType: 'PAYMENT_VOUCHER',
        objectUrl: 'https://storage.googleapis.com/kairos-qa/voucher-cargo-pendiente.pdf',
      },
    });
    await prisma.returnPendingCharge.create({
      data: {
        id: chargeId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        returnId,
        rentalId,
        customerId,
        concept: 'MULTA_COMBUSTIBLE',
        description: 'Multa de combustible S/ 70 + daño S/ 200',
        amount: 270,
        currency: 'PEN',
        status: 'PENDING',
        createdBy: UID,
      },
    });

    const accessGerencia = new PaymentAccessService(buildWorkContext('GERENCIA'), matrixAuth);
    const collectHandler = new CollectPendingChargeHandler(accessGerencia, ps(), audit, matrixAuth, nameResolver);

    // 1. Rechaza sobrepago (> 270)
    await expect(
      collectHandler.execute(
        new CollectPendingChargeCommand(chargeId, UID, company, branch, 'TRANSFERENCIA', voucherId, 300, 'OP-OVER'),
      ),
    ).rejects.toThrow(UnprocessableEntityException);

    // 2. Cobrar S/ 270 con voucher obligatorio
    const collected = await collectHandler.execute(
      new CollectPendingChargeCommand(
        chargeId,
        UID,
        company,
        branch,
        'TRANSFERENCIA',
        voucherId,
        270,
        'OP-C5-270',
        'QA Cliente Ronda4',
      ),
    );
    expect(collected.estado).toBe('PAID');
    expect(collected.montoPagado).toBe(270);
    expect(collected.saldoPendiente).toBe(0);
    expect(collected.voucherUrl).toBe('https://storage.googleapis.com/kairos-qa/voucher-cargo-pendiente.pdf');

    // 3. Reintento idempotente con mismo voucher devuelve PAID sin duplicar
    const retried = await collectHandler.execute(
      new CollectPendingChargeCommand(
        chargeId,
        UID,
        company,
        branch,
        'TRANSFERENCIA',
        voucherId,
        270,
        'OP-C5-270',
        'QA Cliente Ronda4',
      ),
    );
    expect(retried.estado).toBe('PAID');

    // 4. GET /payments/pending-charges refleja estado PAID y cobradoPor para GERENCIA
    const listChargesHandler = new ListPendingChargesHandler(accessGerencia, ps(), matrixAuth, nameResolver);
    const listedCharges = await listChargesHandler.execute(
      new ListPendingChargesQuery(UID, company, branch, 'PAID', 20, 0),
    );
    const foundCharge = listedCharges.data.find((c) => c.id === chargeId);
    expect(foundCharge).toMatchObject({
      estado: 'PAID',
      conceptoLabel: 'Multa de combustible',
      montoPagado: 270,
      cobradoPor: { id: UID, nombre: 'QA Persona Prueba' },
    });

    // 5. GET /payments/movements incluye el cobro con origen PENDING_CHARGE y actor solo para Gerencia
    const movementRepo = new PrismaPaymentMovementRepository(ps());
    const movGerenciaHandler = new ListPaymentMovementsHandler(accessGerencia, movementRepo, matrixAuth, nameResolver);
    const movGerencia = await movGerenciaHandler.execute(
      new ListPaymentMovementsQuery(UID, company, branch, 'PENDING_CHARGE', 20, 0),
    );
    const foundMov = movGerencia.data.find((m) => m.id === chargeId);
    expect(foundMov).toMatchObject({
      source: 'PENDING_CHARGE',
      amount: 270,
      method: 'TRANSFERENCIA',
      operationNumber: 'OP-C5-270',
      voucherUrl: 'https://storage.googleapis.com/kairos-qa/voucher-cargo-pendiente.pdf',
      registradoPor: { id: UID, nombre: 'QA Persona Prueba' },
    });

    // 6. Para FRONT_OFFICE (sin AUDIT.VIEW_ACTORS), no se expone registradoPor
    const accessFront = new PaymentAccessService(buildWorkContext('FRONT_OFFICE'), matrixAuth);
    const movFrontHandler = new ListPaymentMovementsHandler(accessFront, movementRepo, matrixAuth, nameResolver);
    const movFront = await movFrontHandler.execute(
      new ListPaymentMovementsQuery(UID, company, branch, 'PENDING_CHARGE', 20, 0),
    );
    const foundFront = movFront.data.find((m) => m.id === chargeId);
    expect(foundFront?.amount).toBe(270);
    expect(foundFront?.registradoPor).toBeUndefined();
  }, 60000);
});
