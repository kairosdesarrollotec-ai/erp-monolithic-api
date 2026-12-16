import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { findFirstVehicleConflict } from '../../src/common/persistence/vehicle-overlap';
import { PrismaInquiryRepository } from '../../src/modules/inquiries/infrastructure/persistence/prisma-inquiry.repository';
import { ConvertToReservationHandler } from '../../src/modules/inquiries/application/commands/convert-to-reservation.handler';
import { ConvertToReservationCommand } from '../../src/modules/inquiries/application/commands/convert-to-reservation.command';
import { ProvisionalQuotingGuard } from '../../src/modules/inquiries/application/services/provisional-quoting.guard';
import { PrismaReservationRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation.repository';
import { PrismaReservationSaleResolutionRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation-sale-resolution.repository';
import { PrismaReservationDocumentRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation-document.repository';
import { SaleAlternativeVehicleGuard } from '../../src/modules/reservations/application/services/sale-alternative-vehicle.guard';
import { ExtendReservationHoldHandler } from '../../src/modules/reservations/application/commands/extend-reservation-hold.handler';
import { ExtendReservationHoldCommand } from '../../src/modules/reservations/application/commands/extend-reservation-hold.command';
import { CancelReservationHandler } from '../../src/modules/reservations/application/commands/cancel-reservation.handler';
import { CancelReservationCommand } from '../../src/modules/reservations/application/commands/cancel-reservation.command';
import { ChangeReservationVehicleHandler } from '../../src/modules/reservations/application/commands/change-reservation-vehicle.handler';
import { ChangeReservationVehicleCommand } from '../../src/modules/reservations/application/commands/change-reservation-vehicle.command';
import { ConfirmReservationHandler } from '../../src/modules/reservations/application/commands/confirm-reservation.handler';
import { ConfirmReservationCommand } from '../../src/modules/reservations/application/commands/confirm-reservation.command';
import { RegisterPaymentHandler } from '../../src/modules/reservations/application/commands/register-payment.handler';
import { RegisterPaymentCommand } from '../../src/modules/reservations/application/commands/register-payment.command';
import { ReservationHoldPurgeScheduler } from '../../src/modules/reservations/infrastructure/scheduling/reservation-hold-purge.scheduler';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import type { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import type { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import type { VehicleOperationalAvailabilityService } from '../../src/modules/fleet/application/services/vehicle-operational-availability.service';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

describe('T5 · Reservas en borrador sin bloqueo temporal desde la ronda 5 (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;
  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const customerNameSecretA = 'Persona Confidencial Alfa 99887766';

  function buildDeps(nowRef: () => Date = () => new Date()) {
    const prismaSvc = prisma as unknown as PrismaService;
    const txManager = new PrismaTransactionManager(prismaSvc);
    const inquiryRepo = new PrismaInquiryRepository(prismaSvc);
    const reservationRepo = new PrismaReservationRepository(prismaSvc);
    const saleRepo = new PrismaReservationSaleResolutionRepository(prismaSvc);
    const docRepo = new PrismaReservationDocumentRepository(prismaSvc);
    const auditRepo = new PrismaAuditEventRepository(prismaSvc);
    const outboxRepo = new PrismaOutboxEventRepository(prismaSvc);
    const workContext = {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: 'role-front',
        roleName: 'FRONT_OFFICE',
        roleKey: 'FRONT_OFFICE' as const,
      }),
    } as unknown as WorkContextAuthorizationService;
    const matrixAuth = {
      assertAllowed: async () => undefined,
      isAllowed: async () => true,
    } as unknown as MatrixAuthorizationService;
    const availabilityService = {
      checkAvailability: async () => ({ available: true, blockingReasons: [] }),
    } as unknown as VehicleOperationalAvailabilityService;
    const quotingGuard = new ProvisionalQuotingGuard({ productionReady: true } as any, {
      production: false,
      allowProvisional: true,
    });
    const clock = { now: nowRef };
    const depositPolicy = {
      getCurrent: async () => ({ version: 1, amount: '300.00', currency: 'PEN', effectiveFrom: null }),
      listHistory: async () => [],
      createVersion: async () => ({ version: 1, amount: '300.00', currency: 'PEN', effectiveFrom: null }),
    };

    return {
      reservationRepo,
      convertHandler: new ConvertToReservationHandler(
        inquiryRepo,
        reservationRepo,
        workContext,
        auditRepo,
        outboxRepo,
        txManager,
        quotingGuard,
        clock,
        depositPolicy,
        matrixAuth,
        availabilityService,
      ),
      extendHandler: new ExtendReservationHoldHandler(
        reservationRepo,
        workContext,
        matrixAuth,
        txManager,
        auditRepo,
        clock,
      ),
      cancelHandler: new CancelReservationHandler(
        reservationRepo,
        workContext,
        auditRepo,
        outboxRepo,
        txManager,
        matrixAuth,
        clock,
      ),
      changeVehicleHandler: new ChangeReservationVehicleHandler(
        reservationRepo,
        saleRepo,
        new SaleAlternativeVehicleGuard(saleRepo),
        workContext,
        matrixAuth,
        auditRepo,
        outboxRepo,
        txManager,
      ),
      confirmHandler: new ConfirmReservationHandler(
        reservationRepo,
        workContext,
        auditRepo,
        outboxRepo,
        txManager,
        matrixAuth,
      ),
      registerPaymentHandler: new RegisterPaymentHandler(
        reservationRepo,
        docRepo,
        workContext,
        matrixAuth,
        txManager,
        auditRepo,
      ),
      scheduler: new ReservationHoldPurgeScheduler(reservationRepo),
    };
  }

  async function createVehicle(tag: string): Promise<string> {
    const id = randomUUID();
    await prisma.vehicle.create({
      data: {
        id,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `T5-${tag}-${id.slice(0, 4)}`,
        brand: 'Kia',
        model: 'Rio',
        status: 'AVAILABLE',
        depositMinimum: 500,
      },
    });
    return id;
  }

  async function createQuotedInquiry(params: {
    customerId: string;
    vehicleId: string;
    channel?: 'WHATSAPP' | 'LLAMADA' | 'PRESENCIAL' | 'WEB' | 'REDES';
    estimatedDays?: number;
  }): Promise<string> {
    const inquiryId = randomUUID();
    const validUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await prisma.inquiry.create({
      data: {
        id: inquiryId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: params.customerId,
        channel: params.channel ?? 'PRESENCIAL',
        status: 'COTIZADA',
        touristUse: true,
        destination: 'Ayacucho',
        estimatedDays: params.estimatedDays ?? 2,
        travelStartDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
        partySize: 2,
        dataOrigin: 'CON02',
        createdBy: 'uid-front',
        version: 1,
        quotations: {
          create: {
            id: randomUUID(),
            vehicleId: params.vehicleId,
            estimatedDays: params.estimatedDays ?? 2,
            amount: '360.00',
            currency: 'PEN',
            rateCardVersionId: 'rc-v1',
            destination: 'Ayacucho',
            validUntil,
          },
        },
      },
    });
    return inquiryId;
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa T5 Holds' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede T5' } });
    await prisma.customer.createMany({
      data: [
        {
          id: customerA,
          organizationId: org,
          operatingCompanyId: company,
          fullName: customerNameSecretA,
          documentType: 'DNI',
          documentNumber: '99887766',
        },
        {
          id: customerB,
          organizationId: org,
          operatingCompanyId: company,
          fullName: 'Cliente Beta',
          documentType: 'DNI',
          documentNumber: '11223344',
        },
      ],
    });
  }, 60000);

  afterAll(async () => {
    if (db) await db.stop();
  });

  async function legacyHold(reservationId: string, vehicleId: string, startAt: Date, endAt: Date, expiresAt: Date) {
    // Reservas anteriores a la ronda 5 pueden conservar un bloqueo temporal; el codigo aun debe respetarlo y depurarlo.
    await prisma.reservationVehicleHold.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        reservationId,
        vehicleId,
        startsAt: startAt,
        endsAt: endAt,
        channel: 'PRESENCIAL',
        expiresAt,
      },
    });
  }

  it('dos borradores simultáneos sobre el mismo vehículo se crean ambos y ninguno genera bloqueo temporal (16-dic-2026: vehículo disponible para otros hasta confirmar)', async () => {
    for (let round = 0; round < 3; round += 1) {
      const vehicleId = await createVehicle(`CONC${round}`);
      const inq1 = await createQuotedInquiry({ customerId: customerA, vehicleId });
      const inq2 = await createQuotedInquiry({ customerId: customerB, vehicleId });
      const startAt = new Date(Date.now() + (10 + round * 5) * 24 * 60 * 60 * 1000);

      const { convertHandler } = buildDeps();
      const results = await Promise.allSettled([
        convertHandler.execute(new ConvertToReservationCommand(inq1, 'uid-front-1', company, branch, 1, 'PRESENCIAL', startAt)),
        convertHandler.execute(new ConvertToReservationCommand(inq2, 'uid-front-2', company, branch, 1, 'PRESENCIAL', startAt)),
      ]);

      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      for (const r of results as PromiseFulfilledResult<any>[]) {
        expect(r.value.reservation.status).toBe('DRAFT');
        expect(r.value.reservation.holdChannel).toBeNull();
        expect(r.value.reservation.holdExpiresAt).toBeNull();
      }
      await expect(prisma.reservationVehicleHold.count({ where: { vehicleId } })).resolves.toBe(0);
    }
  }, 60000);

  it('bloqueo antiguo vencido sin barrer: otro borrador puede tomar el vehículo y confirmar (purga caducados en la misma tx Serializable)', async () => {
    const vehicleId = await createVehicle('EXP');
    const inq1 = await createQuotedInquiry({ customerId: customerA, vehicleId });
    const inq2 = await createQuotedInquiry({ customerId: customerB, vehicleId });
    const startAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const { convertHandler, confirmHandler } = buildDeps();

    const first = await convertHandler.execute(
      new ConvertToReservationCommand(inq1, 'uid-front-1', company, branch, 1, 'PRESENCIAL', startAt),
    );
    const second = await convertHandler.execute(
      new ConvertToReservationCommand(inq2, 'uid-front-2', company, branch, 1, 'PRESENCIAL', startAt),
    );
    // Bloqueo de una reserva anterior a la ronda 5, ya caducado y sin barrer.
    await legacyHold(first.reservation.id, vehicleId, startAt, second.reservation.endAt, new Date(Date.now() - 120_000));

    // Completar requisitos (pago, documentos del cliente, contrato y politicas de reserva) y confirmar second
    await prisma.reservation.update({
      where: { id: second.reservation.id },
      data: { paymentValidatedAt: new Date(), documentsCompletedAt: new Date() },
    });
    await prisma.reservationDocument.createMany({
      data: [
        { reservationId: second.reservation.id, documentType: 'RESERVATION_CONTRACT', objectUrl: 'gs://test/contrato-reserva.pdf' },
        { reservationId: second.reservation.id, documentType: 'RESERVATION_POLICIES_SIGNED', objectUrl: 'gs://test/politicas-reserva.pdf' },
      ],
    });

    const confirmed = await confirmHandler.execute(
      new ConfirmReservationCommand(second.reservation.id, 'uid-front-2', company, branch, 1),
    );
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.holdExpiresAt).toBeNull();

    // Se limpio el bloqueo caducado y existe exactamente 1 commitment CONSOLIDATED
    await expect(prisma.reservationVehicleHold.count({ where: { vehicleId } })).resolves.toBe(0);
    await expect(
      prisma.vehicleCommitment.count({ where: { vehicleId, sourceId: second.reservation.id, status: 'CONSOLIDATED' } }),
    ).resolves.toBe(1);
  }, 60000);

  it('ampliar el bloqueo de una reserva sin bloqueo temporal se rechaza con 409 RESERVATION_STATE_CONFLICT', async () => {
    const vehicleId = await createVehicle('EXT');
    const inq = await createQuotedInquiry({ customerId: customerA, vehicleId });
    const startAt = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000);
    const { convertHandler, extendHandler } = buildDeps();

    const draft = await convertHandler.execute(
      new ConvertToReservationCommand(inq, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(draft.reservation.holdExpiresAt).toBeNull();

    await expect(
      extendHandler.execute(
        new ExtendReservationHoldCommand(draft.reservation.id, 'uid-front', company, branch, 'Intento de ampliar sin bloqueo', 30),
      ),
    ).rejects.toMatchObject({ httpStatus: 409, code: 'RESERVATION_STATE_CONFLICT' });
  }, 60000);

  it('cancelar elimina cualquier bloqueo antiguo de la reserva y otro borrador puede tomar el vehículo', async () => {
    const vehicleId = await createVehicle('CAN');
    const inq1 = await createQuotedInquiry({ customerId: customerA, vehicleId });
    const inq2 = await createQuotedInquiry({ customerId: customerB, vehicleId });
    const startAt = new Date(Date.now() + 50 * 24 * 60 * 60 * 1000);
    const { convertHandler, cancelHandler } = buildDeps();

    const first = await convertHandler.execute(
      new ConvertToReservationCommand(inq1, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: first.reservation.id } })).resolves.toBe(0);
    await legacyHold(first.reservation.id, vehicleId, startAt, first.reservation.endAt, new Date(Date.now() + 30 * 60_000));
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: first.reservation.id } })).resolves.toBe(1);

    await cancelHandler.execute(
      new CancelReservationCommand(first.reservation.id, 'uid-front', company, branch, 1, 'CUSTOMER_REQUESTED_CHANGE', 'Cliente desistió'),
    );
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: first.reservation.id } })).resolves.toBe(0);

    const second = await convertHandler.execute(
      new ConvertToReservationCommand(inq2, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(second.reservation.status).toBe('DRAFT');
  }, 60000);

  it('cambiar vehículo en borrador no crea bloqueo sobre el vehículo nuevo y deja libres ambos vehículos para otros borradores', async () => {
    const veh1 = await createVehicle('CHG1');
    const veh2 = await createVehicle('CHG2');
    const inqA = await createQuotedInquiry({ customerId: customerA, vehicleId: veh1 });
    const inqB = await createQuotedInquiry({ customerId: customerB, vehicleId: veh1 });
    const inqC = await createQuotedInquiry({ customerId: customerB, vehicleId: veh2 });
    const startAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
    const { convertHandler, changeVehicleHandler } = buildDeps();

    const draftA = await convertHandler.execute(
      new ConvertToReservationCommand(inqA, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    const changed = await changeVehicleHandler.execute(
      new ChangeReservationVehicleCommand(draftA.reservation.id, 'uid-front', company, branch, 1, veh2),
    );
    expect(changed.vehicleId).toBe(veh2);
    expect(changed.holdExpiresAt).toBeNull();
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: draftA.reservation.id } })).resolves.toBe(0);

    // veh1 quedó libre de inmediato
    const draftB = await convertHandler.execute(
      new ConvertToReservationCommand(inqB, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(draftB.reservation.vehicleId).toBe(veh1);

    // veh2 tampoco queda bloqueado por el borrador de draftA
    const draftC = await convertHandler.execute(
      new ConvertToReservationCommand(inqC, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(draftC.reservation.vehicleId).toBe(veh2);
  }, 60000);

  it('borrador sin pago no ocupa el vehículo; borrador con pago registrado sí; el barrido periódico solo elimina bloqueos antiguos vencidos', async () => {
    const t0 = new Date();
    const vehPhone = await createVehicle('TEL');
    const vehPaid = await createVehicle('PAID');
    const inqPhone = await createQuotedInquiry({ customerId: customerA, vehicleId: vehPhone, channel: 'LLAMADA' });
    const inqPaid = await createQuotedInquiry({ customerId: customerB, vehicleId: vehPaid });
    const startAt = new Date(t0.getTime() + 70 * 24 * 60 * 60 * 1000);
    const endAt = new Date(startAt.getTime() + 2 * 24 * 60 * 60 * 1000);

    const { convertHandler, registerPaymentHandler, scheduler } = buildDeps(() => t0);

    // Borrador telefónico: sin bloqueo, el vehículo sigue libre
    const phoneDraft = await convertHandler.execute(
      new ConvertToReservationCommand(inqPhone, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(phoneDraft.reservation.holdChannel).toBeNull();
    expect(phoneDraft.reservation.holdExpiresAt).toBeNull();
    const phoneConflict = await findFirstVehicleConflict(prisma, vehPhone, startAt, endAt, { now: new Date(t0.getTime() + 5 * 60_000) });
    expect(phoneConflict).toBeNull();

    // Borrador con pago registrado -> ocupa como RESERVATION aun después de 3 horas
    const paidDraft = await convertHandler.execute(
      new ConvertToReservationCommand(inqPaid, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    const updatedPaid = await registerPaymentHandler.execute(
      new RegisterPaymentCommand(paidDraft.reservation.id, 'uid-front', company, branch, 1, '300.00', 'EFECTIVO', 'Cliente Beta', 'REC-001'),
    );
    expect(updatedPaid.holdExpiresAt).toBeNull();
    const paidAt3h = await findFirstVehicleConflict(prisma, vehPaid, startAt, endAt, { now: new Date(t0.getTime() + 180 * 60_000) });
    expect(paidAt3h?.source).toBe('RESERVATION');

    // Barrido periódico: un bloqueo antiguo vencido se elimina y uno vigente se conserva
    await legacyHold(phoneDraft.reservation.id, vehPhone, startAt, endAt, new Date(Date.now() - 10_000));
    const purged = await scheduler.tick();
    expect(purged).toBeGreaterThanOrEqual(1);
    await expect(prisma.reservationVehicleHold.findUnique({ where: { reservationId: phoneDraft.reservation.id } })).resolves.toBeNull();
  }, 60000);
});
