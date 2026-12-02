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

describe('T5 · Bloqueo suave temporal de reservas en borrador (Postgres real)', () => {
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

  it('concurrencia real: dos borradores simultáneos sobre el mismo vehículo -> solo UNO obtiene el bloqueo; el otro recibe 409 VEHICLE_HELD_BY_DRAFT con heldUntil y holdingReservationId sin datos personales', async () => {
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

      const fulfilled = results.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const winner = fulfilled[0].value.reservation;
      expect(winner.status).toBe('DRAFT');
      expect(winner.holdChannel).toBe('PRESENCIAL');
      expect(winner.holdExpiresAt).toBeInstanceOf(Date);

      const err = rejected[0].reason;
      expect(err).toMatchObject({
        httpStatus: 409,
        code: 'VEHICLE_HELD_BY_DRAFT',
        extra: {
          heldUntil: winner.holdExpiresAt.toISOString(),
          holdingReservationId: winner.id,
        },
      });
      // Sin datos personales del cliente que retiene el vehículo
      const serializedErr = JSON.stringify({ detail: err.detail, extra: err.extra });
      expect(serializedErr).not.toContain(customerNameSecretA);
      expect(serializedErr).not.toContain('99887766');
      expect(serializedErr).not.toContain('Cliente Beta');

      await expect(prisma.reservationVehicleHold.count({ where: { vehicleId } })).resolves.toBe(1);
    }
  }, 60000);

  it('bloqueo vencido sin barrer: otro borrador puede tomar el vehículo y confirmar (purga caducados y consume el propio en la misma tx Serializable)', async () => {
    const vehicleId = await createVehicle('EXP');
    const inq1 = await createQuotedInquiry({ customerId: customerA, vehicleId });
    const inq2 = await createQuotedInquiry({ customerId: customerB, vehicleId });
    const startAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const { convertHandler, confirmHandler } = buildDeps();

    const first = await convertHandler.execute(
      new ConvertToReservationCommand(inq1, 'uid-front-1', company, branch, 1, 'PRESENCIAL', startAt),
    );
    // Simular bloqueo caducado SIN ejecutar barrido
    await prisma.reservationVehicleHold.update({
      where: { reservationId: first.reservation.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    // Un segundo borrador puede tomar el vehículo aunque el hold vencido siga en tabla
    const second = await convertHandler.execute(
      new ConvertToReservationCommand(inq2, 'uid-front-2', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(second.reservation.holdExpiresAt).toBeInstanceOf(Date);

    // Volvemos a insertar otro bloqueo caducado solapado (de una 3ra reserva) para comprobar limpieza en confirm()
    await prisma.reservationVehicleHold.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        reservationId: first.reservation.id,
        vehicleId,
        startsAt: startAt,
        endsAt: second.reservation.endAt,
        channel: 'PRESENCIAL',
        expiresAt: new Date(Date.now() - 120_000),
      },
    });

    // Completar requisitos y confirmar second
    await prisma.reservation.update({
      where: { id: second.reservation.id },
      data: { paymentValidatedAt: new Date(), documentsCompletedAt: new Date() },
    });

    const confirmed = await confirmHandler.execute(
      new ConfirmReservationCommand(second.reservation.id, 'uid-front-2', company, branch, 1),
    );
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.holdExpiresAt).toBeNull();

    // Se limpiaron tanto el caducado como el propio hold, y existe exactamente 1 commitment CONSOLIDATED
    await expect(prisma.reservationVehicleHold.count({ where: { vehicleId } })).resolves.toBe(0);
    await expect(
      prisma.vehicleCommitment.count({ where: { vehicleId, sourceId: second.reservation.id, status: 'CONSOLIDATED' } }),
    ).resolves.toBe(1);
  }, 60000);

  it('ampliación presencial hasta 60 min (auditada), rechazo > 60 min (422 HOLD_EXTENSION_LIMIT_EXCEEDED) y rechazo en remoto (2 h)', async () => {
    const t0 = new Date(Date.now() - 5 * 60_000);
    const vehiclePresencial = await createVehicle('EXTP');
    const vehicleRemoto = await createVehicle('EXTR');
    const inqPres = await createQuotedInquiry({ customerId: customerA, vehicleId: vehiclePresencial });
    const inqRem = await createQuotedInquiry({ customerId: customerB, vehicleId: vehicleRemoto });
    const startAt = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000);

    const { convertHandler, extendHandler } = buildDeps(() => t0);
    const pres = await convertHandler.execute(
      new ConvertToReservationCommand(inqPres, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(pres.reservation.holdChannel).toBe('PRESENCIAL');
    expect(pres.reservation.holdExpiresAt?.getTime()).toBe(t0.getTime() + 30 * 60_000);

    // Ampliar +30 min (total 60 min) -> OK
    const extended = await extendHandler.execute(
      new ExtendReservationHoldCommand(pres.reservation.id, 'uid-front', company, branch, 'Cliente esperando transferencia en ventanilla', 30),
    );
    expect(extended.holdExpiresAt?.getTime()).toBe(t0.getTime() + 60 * 60_000);

    // Verificar evento de auditoría con motivo
    const auditRow = await prisma.auditEvent.findFirst({
      where: { entityType: 'reservation', entityId: pres.reservation.id, action: 'RESERVATION_HOLD_EXTENDED' },
    });
    expect(auditRow).not.toBeNull();
    expect((auditRow!.changes as any).reason).toBe('Cliente esperando transferencia en ventanilla');

    // Superar 60 min totales -> 422 HOLD_EXTENSION_LIMIT_EXCEEDED
    await expect(
      extendHandler.execute(
        new ExtendReservationHoldCommand(pres.reservation.id, 'uid-front', company, branch, 'Intento extra fuera de tope', 1),
      ),
    ).rejects.toMatchObject({ httpStatus: 422, code: 'HOLD_EXTENSION_LIMIT_EXCEEDED' });

    // Modalidad remota (2 h): no se puede ampliar
    const rem = await convertHandler.execute(
      new ConvertToReservationCommand(inqRem, 'uid-front', company, branch, 1, 'VIRTUAL', startAt),
    );
    expect(rem.reservation.holdChannel).toBe('REMOTO');
    expect(rem.reservation.holdExpiresAt?.getTime()).toBe(t0.getTime() + 120 * 60_000);

    await expect(
      extendHandler.execute(
        new ExtendReservationHoldCommand(rem.reservation.id, 'uid-front', company, branch, 'Intento ampliar remoto', 15),
      ),
    ).rejects.toMatchObject({ httpStatus: 422, code: 'HOLD_EXTENSION_LIMIT_EXCEEDED' });
  }, 60000);

  it('cancelar libera de inmediato el bloqueo y permite otro borrador al instante', async () => {
    const vehicleId = await createVehicle('CAN');
    const inq1 = await createQuotedInquiry({ customerId: customerA, vehicleId });
    const inq2 = await createQuotedInquiry({ customerId: customerB, vehicleId });
    const startAt = new Date(Date.now() + 50 * 24 * 60 * 60 * 1000);
    const { convertHandler, cancelHandler } = buildDeps();

    const first = await convertHandler.execute(
      new ConvertToReservationCommand(inq1, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: first.reservation.id } })).resolves.toBe(1);

    await cancelHandler.execute(
      new CancelReservationCommand(first.reservation.id, 'uid-front', company, branch, 1, 'CUSTOMER_REQUESTED_CHANGE', 'Cliente desistió'),
    );
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: first.reservation.id } })).resolves.toBe(0);

    const second = await convertHandler.execute(
      new ConvertToReservationCommand(inq2, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(second.reservation.holdExpiresAt).toBeInstanceOf(Date);
  }, 60000);

  it('cambiar vehículo en borrador libera el bloqueo anterior y crea uno nuevo sobre el vehículo alternativo', async () => {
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
    expect(changed.holdExpiresAt).toBeInstanceOf(Date);

    // veh1 quedó libre de inmediato
    const draftB = await convertHandler.execute(
      new ConvertToReservationCommand(inqB, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(draftB.reservation.vehicleId).toBe(veh1);

    // veh2 ahora está bloqueado por draftA
    await expect(
      convertHandler.execute(new ConvertToReservationCommand(inqC, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt)),
    ).rejects.toMatchObject({
      httpStatus: 409,
      code: 'VEHICLE_HELD_BY_DRAFT',
      extra: { holdingReservationId: draftA.reservation.id },
    });
  }, 60000);

  it('operador que abandona borrador telefónico vence a los 30 min; borrador con pago registrado mantiene ocupación indefinida como hoy; barrido periódico solo elimina vencidos', async () => {
    const t0 = new Date();
    const vehPhone = await createVehicle('TEL');
    const vehPaid = await createVehicle('PAID');
    const inqPhone = await createQuotedInquiry({ customerId: customerA, vehicleId: vehPhone, channel: 'LLAMADA' });
    const inqPaid = await createQuotedInquiry({ customerId: customerB, vehicleId: vehPaid });
    const startAt = new Date(t0.getTime() + 70 * 24 * 60 * 60 * 1000);
    const endAt = new Date(startAt.getTime() + 2 * 24 * 60 * 60 * 1000);

    const { convertHandler, registerPaymentHandler, scheduler } = buildDeps(() => t0);

    // Borrador telefónico presencial -> 30 min
    const phoneDraft = await convertHandler.execute(
      new ConvertToReservationCommand(inqPhone, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    expect(phoneDraft.reservation.holdChannel).toBe('PRESENCIAL');
    expect(phoneDraft.reservation.holdExpiresAt?.getTime()).toBe(t0.getTime() + 30 * 60_000);

    // A los 29 min sigue ocupado (HOLD); a los 31 min ya venció y está libre
    const at29 = await findFirstVehicleConflict(prisma, vehPhone, startAt, endAt, { now: new Date(t0.getTime() + 29 * 60_000) });
    expect(at29?.source).toBe('HOLD');
    const at31 = await findFirstVehicleConflict(prisma, vehPhone, startAt, endAt, { now: new Date(t0.getTime() + 31 * 60_000) });
    expect(at31).toBeNull();

    // Borrador con pago registrado -> se comporta como hoy (ocupa como RESERVATION aun después de 3 horas)
    const paidDraft = await convertHandler.execute(
      new ConvertToReservationCommand(inqPaid, 'uid-front', company, branch, 1, 'PRESENCIAL', startAt),
    );
    const updatedPaid = await registerPaymentHandler.execute(
      new RegisterPaymentCommand(paidDraft.reservation.id, 'uid-front', company, branch, 1, '300.00', 'EFECTIVO', 'Cliente Beta', 'REC-001'),
    );
    expect(updatedPaid.holdExpiresAt).toBeNull();
    const paidAt3h = await findFirstVehicleConflict(prisma, vehPaid, startAt, endAt, { now: new Date(t0.getTime() + 180 * 60_000) });
    expect(paidAt3h?.source).toBe('RESERVATION');

    // Barrido periódico: caducamos manualmente el hold telefónico y dejamos un hold vigente en otro vehículo
    await prisma.reservationVehicleHold.update({
      where: { reservationId: phoneDraft.reservation.id },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });
    const purged = await scheduler.tick();
    expect(purged).toBeGreaterThanOrEqual(1);
    await expect(prisma.reservationVehicleHold.findUnique({ where: { reservationId: phoneDraft.reservation.id } })).resolves.toBeNull();
  }, 60000);
});
