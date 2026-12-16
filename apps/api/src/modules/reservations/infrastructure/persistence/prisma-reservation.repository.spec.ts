import { PrismaReservationRepository, isVehicleCommitmentExclusionViolation } from './prisma-reservation.repository';
import { VehicleHeldByDraftError, VehicleNotAvailableError } from '../../domain/reservation-errors';

const START = new Date('2026-10-20T00:00:00.000Z');
const END = new Date('2026-10-25T00:00:00.000Z');

function buildPrisma(commitments: unknown[] = [], reservations: unknown[] = []) {
  return {
    vehicleCommitment: { findMany: jest.fn().mockResolvedValue(commitments) },
    reservation: { findMany: jest.fn().mockResolvedValue(reservations) },
  };
}

describe('PrismaReservationRepository.isVehicleAvailable', () => {
  it('no está disponible si hay un vehicle_commitment solapado (alquiler / reserva confirmada)', async () => {
    const prisma = buildPrisma([{ vehicleId: 'v1', startsAt: START, endsAt: END }]);
    const repo = new PrismaReservationRepository(prisma as never);

    expect(await repo.isVehicleAvailable('v1', START, END)).toBe(false);
    expect(prisma.vehicleCommitment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: { in: ['ACTIVE', 'CONSOLIDATED'] } }) }),
    );
  });

  it('no está disponible si hay una reserva no terminal solapada', async () => {
    const prisma = buildPrisma([], [{ vehicleId: 'v1', startAt: START, endAt: END }]);
    const repo = new PrismaReservationRepository(prisma as never);

    expect(await repo.isVehicleAvailable('v1', START, END)).toBe(false);
  });

  it('está disponible si ninguna fuente tiene solape', async () => {
    const repo = new PrismaReservationRepository(buildPrisma() as never);

    expect(await repo.isVehicleAvailable('v1', START, END)).toBe(true);
  });
});

describe('PrismaReservationRepository.confirm - VEHICLE_NOT_AVAILABLE', () => {
  it('lanza VehicleNotAvailableError (409) con las fechas ocupadas en español', async () => {
    const reservation = {
      id: 'res-1',
      vehicleId: 'v1',
      startAt: START,
      endAt: END,
      version: 1,
      paymentValidatedAt: new Date(),
      documentsCompletedAt: new Date(),
    };
    const tx = {
      reservation: { findFirst: jest.fn().mockResolvedValue(reservation), findMany: jest.fn().mockResolvedValue([]) },
      vehicleCommitment: {
        findMany: jest.fn().mockResolvedValue([
          { vehicleId: 'v1', startsAt: new Date('2026-10-22T00:00:00Z'), endsAt: new Date('2026-10-28T00:00:00Z') },
        ]),
        create: jest.fn(),
      },
    };
    const repo = new PrismaReservationRepository({} as never);
    const scope = { organizationId: 'o', operatingCompanyId: 'c', branchId: 'b' };

    const error = await repo.confirm('res-1', scope, 1, tx as never).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(VehicleNotAvailableError);
    const err = error as VehicleNotAvailableError;
    expect(err.httpStatus).toBe(409);
    expect(err.code).toBe('VEHICLE_NOT_AVAILABLE');
    expect(err.detail).toContain('21/10/2026 al 27/10/2026') // 00:00Z = 19:00 del dia previo en Lima (DEC-TZ-LIMA-001);
    expect(tx.vehicleCommitment.create).not.toHaveBeenCalled();
  });
});

describe('PrismaReservationRepository.confirm - exclusion de rango en BD (PEND-07)', () => {
  const scope = { organizationId: 'o', operatingCompanyId: 'c', branchId: 'b' };
  const reservation = {
    id: 'res-1', vehicleId: 'v1', startAt: START, endAt: END, version: 1,
    paymentValidatedAt: new Date(), documentsCompletedAt: new Date(),
  };

  it('si el INSERT del commitment viola la exclusion (23P01, carrera perdida) -> 409 VEHICLE_NOT_AVAILABLE, no un 500', async () => {
    const dbError = Object.assign(new Error('conflicting key value violates exclusion constraint "vehicle_commitments_no_overlap_excl"'), { code: 'P2010', meta: { code: '23P01' } });
    const tx = {
      reservation: { findFirst: jest.fn().mockResolvedValue(reservation), findMany: jest.fn().mockResolvedValue([]) },
      vehicleCommitment: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockRejectedValue(dbError) },
    };
    const repo = new PrismaReservationRepository({} as never);

    const error = await repo.confirm('res-1', scope, 1, tx as never).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(VehicleNotAvailableError);
    expect((error as VehicleNotAvailableError).httpStatus).toBe(409);
  });

  it('otros errores del INSERT se propagan sin traducir', async () => {
    const boom = new Error('connection reset');
    const tx = {
      reservation: { findFirst: jest.fn().mockResolvedValue(reservation), findMany: jest.fn().mockResolvedValue([]) },
      vehicleCommitment: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockRejectedValue(boom) },
    };
    const repo = new PrismaReservationRepository({} as never);

    await expect(repo.confirm('res-1', scope, 1, tx as never)).rejects.toBe(boom);
  });

  it('isVehicleCommitmentExclusionViolation reconoce 23P01 por meta.code, code o nombre de la constraint', () => {
    expect(isVehicleCommitmentExclusionViolation({ meta: { code: '23P01' } })).toBe(true);
    expect(isVehicleCommitmentExclusionViolation({ code: '23P01' })).toBe(true);
    expect(isVehicleCommitmentExclusionViolation(new Error('violates exclusion constraint "vehicle_commitments_no_overlap_excl"'))).toBe(true);
    expect(isVehicleCommitmentExclusionViolation(new Error('unique constraint failed'))).toBe(false);
    expect(isVehicleCommitmentExclusionViolation(null)).toBe(false);
  });
});

describe('PrismaReservationRepository.create', () => {
  it('persiste canComeToOffice y customerLocation', async () => {
    const createdRow = {
      id: 'res-new',
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      inquiryId: 'inq-1',
      customerId: 'cust-1',
      vehicleId: 'v1',
      channelMode: 'PRESENCIAL',
      canComeToOffice: true,
      customerLocation: 'AYACUCHO',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      paymentValidatedAt: null,
      documentsCompletedAt: null,
      confirmedAt: null,
      paymentMethod: null,
      paymentAmount: null,
      paymentOperationNumber: null,
      payerName: null,
      paymentVoucherDocumentId: null,
      paymentRegisteredBy: null,
      createdAt: new Date(),
      createdBy: 'uid-1',
      version: 1,
      status: 'DRAFT',
      customer: { fullName: 'Juan Perez' },
      vehicle: { brand: 'Toyota', model: 'Hilux', plate: 'ABC-123', passengerCapacity: 5, depositMinimum: null, fuelPrice: null },
    };

    const prisma = {
      reservation: {
        create: jest.fn().mockResolvedValue(createdRow),
      },
    };
    const repo = new PrismaReservationRepository(prisma as never);

    const result = await repo.create({
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      inquiryId: 'inq-1',
      customerId: 'cust-1',
      vehicleId: 'v1',
      channelMode: 'PRESENCIAL',
      canComeToOffice: true,
      customerLocation: 'AYACUCHO',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      createdBy: 'uid-1',
    });

    expect(prisma.reservation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          canComeToOffice: true,
          customerLocation: 'AYACUCHO',
        }),
      }),
    );
    expect(result.canComeToOffice).toBe(true);
    expect(result.customerLocation).toBe('AYACUCHO');
  });

  it('16-dic-2026: ya no se crea bloqueo (hold) del vehículo al crear la reserva (PRESENCIAL, REMOTO ni borrador sin vehículo)', async () => {
    const now = new Date('2026-12-02T15:00:00.000Z');
    const baseRow = {
      id: 'res-hold-1',
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      inquiryId: 'inq-1',
      customerId: 'cust-1',
      vehicleId: 'v1',
      channelMode: 'PRESENCIAL',
      canComeToOffice: true,
      customerLocation: 'AYACUCHO',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      paymentValidatedAt: null,
      documentsCompletedAt: null,
      confirmedAt: null,
      paymentMethod: null,
      paymentAmount: null,
      paymentOperationNumber: null,
      payerName: null,
      paymentVoucherDocumentId: null,
      paymentRegisteredBy: null,
      createdAt: now,
      createdBy: 'uid-1',
      version: 1,
      status: 'DRAFT',
      customer: { fullName: 'Juan Perez' },
      vehicle: { brand: 'Toyota', model: 'Hilux', plate: 'ABC-123', passengerCapacity: 5, depositMinimum: null, fuelPrice: null },
    };

    const holdCreate = jest.fn().mockImplementation(({ data }: { data: any }) => Promise.resolve(data));
    const prisma = {
      vehicleCommitment: { findMany: jest.fn().mockResolvedValue([]) },
      reservation: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue(baseRow),
      },
      reservationVehicleHold: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: holdCreate,
      },
    };
    const repo = new PrismaReservationRepository(prisma as never);

    // Presencial (30 min)
    const presencial = await repo.create({
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      inquiryId: 'inq-1',
      customerId: 'cust-1',
      vehicleId: 'v1',
      channelMode: 'PRESENCIAL',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      createdBy: 'uid-1',
      now,
    });
    expect(presencial.holdChannel).toBeNull();
    expect(presencial.holdExpiresAt).toBeNull();
    expect(holdCreate).not.toHaveBeenCalled();

    // Remoto (2 h)
    const remoto = await repo.create({
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      inquiryId: 'inq-2',
      customerId: 'cust-1',
      vehicleId: 'v1',
      channelMode: 'VIRTUAL',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      createdBy: 'uid-1',
      now,
    });
    expect(remoto.holdChannel).toBeNull();
    expect(remoto.holdExpiresAt).toBeNull();
    expect(holdCreate).not.toHaveBeenCalled();

    // Borrador sin vehículo no crea bloqueo
    holdCreate.mockClear();
    await repo.create({
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      customerId: 'cust-1',
      vehicleId: '',
      channelMode: 'PRESENCIAL',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      createdBy: 'uid-1',
      now,
    });
    expect(holdCreate).not.toHaveBeenCalled();
  });

  it('T5: segundo borrador sobre vehículo con bloqueo vigente falla con 409 VEHICLE_HELD_BY_DRAFT con heldUntil y holdingReservationId (sin datos personales)', async () => {
    const now = new Date('2026-12-02T15:05:00.000Z');
    const heldUntil = new Date('2026-12-02T15:30:00.000Z');
    const prisma = {
      vehicleCommitment: { findMany: jest.fn().mockResolvedValue([]) },
      reservation: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
      reservationVehicleHold: {
        findMany: jest.fn().mockResolvedValue([
          { vehicleId: 'v1', reservationId: 'res-holding-99', startsAt: START, endsAt: END, expiresAt: heldUntil },
        ]),
      },
    };
    const repo = new PrismaReservationRepository(prisma as never);

    const err = await repo
      .create({
        organizationId: 'o',
        operatingCompanyId: 'c',
        branchId: 'b',
        customerId: 'cust-2',
        vehicleId: 'v1',
        channelMode: 'PRESENCIAL',
        startAt: START,
        endAt: END,
        requiredPaymentAmount: '300.00',
        currency: 'PEN',
        paymentPolicyVersion: 1,
        createdBy: 'uid-2',
        now,
      })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(VehicleHeldByDraftError);
    const domainErr = err as VehicleHeldByDraftError;
    expect(domainErr.httpStatus).toBe(409);
    expect(domainErr.code).toBe('VEHICLE_HELD_BY_DRAFT');
    expect(domainErr.extra).toEqual({
      heldUntil: heldUntil.toISOString(),
      holdingReservationId: 'res-holding-99',
    });
    // Sin datos personales en el payload de error
    expect(JSON.stringify(domainErr.extra)).not.toContain('customer');
    expect(prisma.reservation.create).not.toHaveBeenCalled();
  });

  it('R5: registerPayment elimina reservationVehicleHold y deja holdExpiresAt en null', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const updatedRow = {
      id: 'res-paid-qa',
      organizationId: 'o',
      operatingCompanyId: 'c',
      branchId: 'b',
      inquiryId: null,
      customerId: 'cust-qa',
      vehicleId: 'v1',
      status: 'DRAFT',
      channelMode: 'PRESENCIAL',
      canComeToOffice: true,
      customerLocation: 'AYACUCHO',
      startAt: START,
      endAt: END,
      requiredPaymentAmount: { toString: () => '300.00' },
      currency: 'PEN',
      paymentPolicyVersion: 1,
      paymentValidatedAt: new Date('2026-12-03T15:00:00Z'),
      paymentAmount: { toFixed: () => '300.00' },
      paymentMethod: 'YAPE',
      paymentOperationNumber: 'OP-QA-1',
      payerName: 'Cliente QA',
      paymentVoucherDocumentId: 'doc-v-1',
      paymentRegisteredBy: 'uid-qa',
      documentsCompletedAt: null,
      confirmedAt: null,
      createdAt: new Date('2026-12-03T14:40:00Z'),
      createdBy: 'uid-qa',
      createdByName: 'Operador QA',
      version: 2,
      customer: { fullName: 'Cliente QA' },
      vehicle: { plate: 'QA-111', brand: 'Kia', model: 'Rio', passengerCapacity: 5, depositMinimum: 500, fuelPrice: 18 },
      documents: [],
      vehicleHold: null,
    };
    const tx = {
      reservationVehicleHold: {
        findUnique: jest.fn().mockResolvedValue({ id: 'hold-qa-1' }),
        deleteMany,
      },
      reservation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: jest.fn().mockResolvedValue(updatedRow),
      },
    };

    const repo = new PrismaReservationRepository({} as never);
    const saved = await repo.registerPayment(
      'res-paid-qa',
      { organizationId: 'o', operatingCompanyId: 'c', branchId: 'b' },
      1,
      {
        amount: '300.00',
        method: 'YAPE',
        operationNumber: 'OP-QA-1',
        payerName: 'Cliente QA',
        voucherDocumentId: 'doc-v-1',
        registeredBy: 'uid-qa',
      },
      tx as never,
    );

    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'hold-qa-1' } });
    expect(saved.holdExpiresAt).toBeNull();
    expect(saved.paymentValidatedAt).toBeInstanceOf(Date);
  });

  it('2026-12-04: purgeExpiredHolds persiste holdExpiredAt en la reserva y registra RESERVATION_HOLD_EXPIRED en auditoría', async () => {
    const expiredAt = new Date('2026-12-04T10:30:00.000Z');
    const now = new Date('2026-12-04T10:35:00.000Z');
    const tx = {
      reservationVehicleHold: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'hold-exp-1',
            organizationId: 'org-1',
            reservationId: 'res-exp-1',
            vehicleId: 'veh-1',
            channel: 'PRESENCIAL',
            expiresAt: expiredAt,
          },
        ]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      reservation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditEvent: {
        create: jest.fn().mockResolvedValue({ id: 'evt-1' }),
      },
    };
    const prisma = {
      reservationVehicleHold: { findMany: tx.reservationVehicleHold.findMany },
      $transaction: jest.fn((cb: (client: unknown) => Promise<unknown>) => cb(tx)),
    };

    const repo = new PrismaReservationRepository(prisma as never);
    const purged = await repo.purgeExpiredHolds(now);

    expect(purged).toBe(1);
    expect(tx.reservationVehicleHold.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['hold-exp-1'] } },
    });
    expect(tx.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: 'res-exp-1', status: 'DRAFT', paymentValidatedAt: null, holdExpiredAt: null },
      data: { holdExpiredAt: expiredAt },
    });
    expect(tx.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: 'org-1',
        actorUserId: null,
        entityType: 'reservation',
        entityId: 'res-exp-1',
        action: 'RESERVATION_HOLD_EXPIRED',
        changes: expect.objectContaining({
          vehicleId: 'veh-1',
          holdExpiredAt: expiredAt.toISOString(),
          reason: 'HOLD_EXPIRED',
        }),
      }),
    });
  });
});

