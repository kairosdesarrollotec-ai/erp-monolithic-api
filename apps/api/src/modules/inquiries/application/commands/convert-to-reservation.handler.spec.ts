import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { QuotingNotProductionReadyError } from '../../domain/inquiry-errors';
import { ConvertToReservationHandler } from './convert-to-reservation.handler';
import { ConvertToReservationCommand } from './convert-to-reservation.command';
import { ProvisionalQuotingGuard } from '../services/provisional-quoting.guard';
import {
  InquiryAlreadyConvertedError,
  InquiryNotTouristUseError,
  InquiryNotTransitionableError,
  QuotationExpiredError,
} from '../../domain/inquiry-errors';
import { CustomerBlockedError } from '../../../rentals/domain/rental-errors';
import { ReservationRepositoryPort } from '../../../reservations/application/ports/reservation-repository.port';
import {
  ChannelModeMismatchError,
  InquiryAlreadyHasReservationError,
  ReservationExceedsGuaranteeError,
} from '../../../reservations/domain/reservation-errors';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import {
  BRANCH,
  COMPANY,
  FixedClock,
  ORG,
  SCOPE,
  buildInquiry,
  buildInquiryRepository,
  buildQuotation,
  buildTransactionManager,
  buildWorkContext,
  buildMatrixAuth,
} from '../../testing/inquiry-test-fixtures';

const NOW = new Date('2026-09-23T15:00:00Z');
const START = new Date('2026-10-01T14:00:00Z');

function quotedInquiry(overrides: Parameters<typeof buildInquiry>[0] = {}) {
  return buildInquiry({
    status: 'COTIZADA',
    version: 2,
    quotations: [
      buildQuotation({ id: 'quo-old', vehicleId: 'veh-old', estimatedDays: 5, createdAt: new Date('2026-09-22T10:00:00Z'), validUntil: new Date('2026-09-25T10:00:00Z') }),
      buildQuotation({ id: 'quo-new', vehicleId: 'veh-new', estimatedDays: 2, createdAt: new Date('2026-09-23T10:00:00Z'), validUntil: new Date('2026-09-26T10:00:00Z') }),
    ],
    ...overrides,
  });
}

function build(options: {
  existing?: ReturnType<typeof buildInquiry> | null;
  role?: Parameters<typeof buildWorkContext>[0];
  production?: boolean;
  now?: Date;
  depositMinimum?: number | null;
  customerStatus?: string;
  availabilityService?: any;
} = {}) {
  const existing = options.existing === undefined ? quotedInquiry() : options.existing;
  const inquiries = buildInquiryRepository(existing);
  const reservations = {
    create: jest.fn().mockResolvedValue({ id: 'res-1', inquiryId: 'inq-1', status: 'DRAFT' }),
    findCustomerById: jest.fn().mockResolvedValue({ id: 'cust-1', organizationId: ORG, operatingCompanyId: COMPANY, status: options.customerStatus ?? 'NORMAL' }),
    findVehicleById: jest.fn().mockResolvedValue({ id: 'veh-new', depositMinimum: options.depositMinimum === undefined ? 500 : options.depositMinimum }),
  } as unknown as jest.Mocked<ReservationRepositoryPort>;
  const audit = { recordInquiryEvent: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<AuditEventRepositoryPort>;
  const outbox = { publish: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<OutboxEventRepositoryPort>;
  const transactions = buildTransactionManager();
  const fleet = { productionReady: false } as any;
  const guard = new ProvisionalQuotingGuard(fleet, { production: options.production ?? false, allowProvisional: false });
  const clock = new FixedClock(options.now ?? NOW);
  const depositPolicy = {
    getCurrent: jest.fn().mockResolvedValue({ version: 1, amount: '300.00', currency: 'PEN', effectiveFrom: null }),
    listHistory: jest.fn(),
    createVersion: jest.fn(),
  };
  const matrixAuth = buildMatrixAuth();
  const availabilityService = options.availabilityService ?? {
    checkAvailability: jest.fn().mockResolvedValue({ available: true }),
  };
  const handler = new ConvertToReservationHandler(
    inquiries,
    reservations,
    buildWorkContext(options.role),
    audit,
    outbox,
    transactions,
    guard,
    clock,
    depositPolicy,
    matrixAuth,
    availabilityService,
  );
  return { handler, inquiries, reservations, audit, outbox, transactions, clock, depositPolicy, matrixAuth, availabilityService };
}

const command = (startAt: Date = START) =>
  new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', startAt);

describe('ConvertToReservationHandler (caso de uso unico Consulta -> Reserva)', () => {
  it('en UNA transaccion ReadCommitted (con bloqueo de fila por vehiculo): transiciona a CONVERTIDA, crea la reserva desde la cotizacion vigente y audita', async () => {
    const { handler, inquiries, reservations, audit, outbox, transactions } = build();

    const result = await handler.execute(command());

    expect(transactions.run).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'ReadCommitted' });
    expect(inquiries.findById).toHaveBeenLastCalledWith('inq-1', SCOPE, transactions.tx);
    expect(inquiries.convertToReservation).toHaveBeenCalledWith({ id: 'inq-1', ...SCOPE, expectedVersion: 2, interaction: expect.objectContaining({ channel: 'WHATSAPP', outcome: 'CONVERTIDA_A_RESERVA' }) }, ['COTIZADA'], transactions.tx);
    expect(reservations.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        branchId: BRANCH,
        inquiryId: 'inq-1',
        customerId: 'cust-1',
        vehicleId: 'veh-new',
        startAt: START,
        endAt: new Date('2026-10-03T14:00:00Z'),
      }),
      transactions.tx,
    );
    expect(audit.recordInquiryEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'INQUIRY_CONVERTED_TO_RESERVATION', changes: expect.objectContaining({ quotationId: 'quo-new', reservationId: 'res-1' }) }),
      transactions.tx,
    );
    expect(outbox.publish).toHaveBeenCalledWith(
      expect.objectContaining({ aggregateType: 'Reservation', aggregateId: 'res-1', eventType: 'ReservationCreated' }),
      transactions.tx,
    );
    expect(result.reservation.id).toBe('res-1');
  });

  it('P-07: publica ConsultaConvertida.v1 (target RESERVATION) en la misma transaccion, ademas de ReservationCreated', async () => {
    const { handler, outbox, transactions } = build();

    await handler.execute(command());

    expect(outbox.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregateType: 'inquiry',
        aggregateId: 'inq-1',
        eventType: 'ConsultaConvertida.v1',
        payload: expect.objectContaining({ inquiryId: 'inq-1', target: 'RESERVATION', reservationId: 'res-1', quotationId: 'quo-new' }),
      }),
      transactions.tx,
    );
    expect(outbox.publish).toHaveBeenCalledTimes(2);
  });

  it('PEND-13: periodo invalido (cotizacion con 0 dias => startAt >= endAt) -> 400 INVALID_PERIOD; no transiciona ni crea', async () => {
    const { handler, inquiries, reservations } = build({
      existing: buildInquiry({
        status: 'COTIZADA',
        version: 2,
        quotations: [buildQuotation({ id: 'quo-0', vehicleId: 'veh-new', estimatedDays: 0, createdAt: new Date('2026-09-23T10:00:00Z'), validUntil: new Date('2026-09-26T10:00:00Z') })],
      }),
    });

    await expect(handler.execute(command())).rejects.toMatchObject({ code: 'INVALID_PERIOD', httpStatus: 400 });
    expect(inquiries.convertToReservation).not.toHaveBeenCalled();
    expect(reservations.create).not.toHaveBeenCalled();
  });

  it('PEND-08: PRESENCIAL con canComeToOffice=false -> 422 CHANNEL_MODE_MISMATCH; no transiciona ni crea', async () => {
    const { handler, inquiries, reservations } = build();

    await expect(
      handler.execute(new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START, false)),
    ).rejects.toMatchObject({ code: 'CHANNEL_MODE_MISMATCH', httpStatus: 422 });
    expect(inquiries.convertToReservation).not.toHaveBeenCalled();
    expect(reservations.create).not.toHaveBeenCalled();
  });

  it('PEND-08: VIRTUAL con canComeToOffice=false convierte con normalidad', async () => {
    const { handler, reservations } = build();

    await handler.execute(new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'VIRTUAL', START, false, 'FUERA_DE_AYACUCHO'));

    expect(reservations.create).toHaveBeenCalledWith(expect.objectContaining({ channelMode: 'VIRTUAL' }), expect.anything());
  });

  it('P-13: cliente ROJO -> 422 CUSTOMER_BLOCKED; no transiciona ni crea reserva', async () => {
    const { handler, inquiries, reservations } = build({ customerStatus: 'ROJO' });

    await expect(handler.execute(command())).rejects.toBeInstanceOf(CustomerBlockedError);
    expect(inquiries.convertToReservation).not.toHaveBeenCalled();
    expect(reservations.create).not.toHaveBeenCalled();
  });

  it('P-13: cliente AMBAR no bloquea', async () => {
    const { handler, reservations } = build({ customerStatus: 'AMBAR' });

    await handler.execute(command());

    expect(reservations.create).toHaveBeenCalled();
  });

  it('P-05: touristUse=false -> 422 INQUIRY_NOT_TOURIST_USE; no transiciona ni crea reserva', async () => {
    const { handler, inquiries, reservations } = build({ existing: quotedInquiry({ touristUse: false }) });

    await expect(handler.execute(command())).rejects.toBeInstanceOf(InquiryNotTouristUseError);
    expect(inquiries.convertToReservation).not.toHaveBeenCalled();
    expect(reservations.create).not.toHaveBeenCalled();
  });

  describe('F-01: la reserva nunca supera la garantia del vehiculo', () => {
    it('rechaza con 422 RESERVATION_EXCEEDS_GUARANTEE si el monto de la politica (300) supera la garantia del vehiculo; no transiciona ni crea', async () => {
      const { handler, inquiries, reservations } = build({ depositMinimum: 250 });

      await expect(handler.execute(command())).rejects.toBeInstanceOf(ReservationExceedsGuaranteeError);
      expect(inquiries.convertToReservation).not.toHaveBeenCalled();
      expect(reservations.create).not.toHaveBeenCalled();
    });

    it('acepta si el monto es igual a la garantia', async () => {
      const { handler, reservations } = build({ depositMinimum: 300 });

      await handler.execute(command());
      expect(reservations.create).toHaveBeenCalled();
    });

    it('sin garantia definida en Flota (null) no hay tope', async () => {
      const { handler, reservations } = build({ depositMinimum: null });

      await handler.execute(command());
      expect(reservations.create).toHaveBeenCalled();
    });
  });

  describe('vigencia de la cotizacion (hallazgo ALTO "acepta cotizaciones vencidas")', () => {
    it('rechaza con 409 QUOTATION_EXPIRED si la cotizacion mas reciente ya vencio, sin crear la reserva', async () => {
      const { handler, reservations, inquiries } = build({ now: new Date('2026-09-26T10:00:00Z') });

      await expect(handler.execute(command())).rejects.toBeInstanceOf(QuotationExpiredError);
      expect(inquiries.convertToReservation).not.toHaveBeenCalled();
      expect(reservations.create).not.toHaveBeenCalled();
    });

    it('no "salta" a una cotizacion mas antigua aunque la mas reciente haya vencido', async () => {
      const inquiry = quotedInquiry({
        quotations: [
          buildQuotation({ id: 'quo-old', createdAt: new Date('2026-09-20T10:00:00Z'), validUntil: new Date('2026-12-31T00:00:00Z') }),
          buildQuotation({ id: 'quo-new', createdAt: new Date('2026-09-21T10:00:00Z'), validUntil: new Date('2026-09-22T00:00:00Z') }),
        ],
      });
      const { handler, reservations } = build({ existing: inquiry });

      await expect(handler.execute(command())).rejects.toBeInstanceOf(QuotationExpiredError);
      expect(reservations.create).not.toHaveBeenCalled();
    });

    it('evalua la vigencia DENTRO de la transaccion (carrera: vence entre la pre-validacion y el commit)', async () => {
      const { handler, reservations, transactions, clock } = build();
      transactions.run.mockImplementation(async (work: any) => {
        clock.set(new Date('2026-09-27T00:00:00Z')); // el reloj avanza mientras espera la transaccion
        return work(transactions.tx);
      });

      await expect(handler.execute(command())).rejects.toBeInstanceOf(QuotationExpiredError);
      expect(reservations.create).not.toHaveBeenCalled();
    });

    it('usa el estado RE-LEIDO dentro de la transaccion (si alguien recotizo, usa la nueva cotizacion)', async () => {
      const { handler, inquiries, reservations } = build();
      const requoted = quotedInquiry({
        version: 3,
        quotations: [buildQuotation({ id: 'quo-requoted', vehicleId: 'veh-3', createdAt: new Date('2026-09-23T14:00:00Z') })],
      });
      inquiries.findById.mockResolvedValueOnce(quotedInquiry()).mockResolvedValueOnce(requoted);

      await handler.execute(command());

      expect(reservations.create).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'veh-3' }), expect.anything());
    });
  });

  describe('cardinalidad 1:1 (hallazgo CRITICO)', () => {
    it('propaga 409 INQUIRY_ALREADY_CONVERTED cuando la base rechaza una segunda reserva (UNIQUE inquiry_id)', async () => {
      const { handler, reservations } = build();
      reservations.create.mockRejectedValue(new InquiryAlreadyHasReservationError());

      await expect(handler.execute(command())).rejects.toBeInstanceOf(InquiryAlreadyHasReservationError);
    });

    it.each(['REGISTRADA', 'CONVERTIDA', 'CERRADA_SIN_CONVERSION'] as const)('rechaza convertir una consulta %s', async (status) => {
      const { handler, reservations } = build({ existing: quotedInquiry({ status }) });

      await expect(handler.execute(command())).rejects.toBeInstanceOf(InquiryNotTransitionableError);
      expect(reservations.create).not.toHaveBeenCalled();
    });
  });

  it('rechaza una fecha de inicio que no es futura (BDD-CON-001 10.4: inmediata -> Alquiler)', async () => {
    const { handler } = build();

    const error = await handler.execute(command(NOW)).catch((e) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toEqual(expect.objectContaining({ code: 'RESERVATION_START_NOT_IN_FUTURE' }));
  });

  it('rechaza si la consulta no tiene cliente formal asociado', async () => {
    const { handler } = build({ existing: quotedInquiry({ customerId: null }) });

    const error = await handler.execute(command()).catch((e) => e);

    expect(error.getResponse()).toEqual(expect.objectContaining({ code: 'CUSTOMER_REQUIRED_FOR_CONVERSION' }));
  });

  it('responde 404 si la consulta no esta en el scope (otra sede/empresa)', async () => {
    const { handler } = build({ existing: null });

    await expect(handler.execute(command())).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['GERENCIA', 'AUDITORIA', 'CAMPO'] as const)('RBAC: rechaza convertir con rol %s', async (role) => {
    const { handler, transactions } = build({ role });

    await expect(handler.execute(command())).rejects.toBeInstanceOf(ForbiddenException);
    expect(transactions.run).not.toHaveBeenCalled();
  });

  it('en produccion, con Flota/tarifario provisionales, responde 503 sin tocar la base', async () => {
    const { handler, transactions } = build({ production: true });

    await expect(handler.execute(command())).rejects.toBeInstanceOf(QuotingNotProductionReadyError);
    expect(transactions.run).not.toHaveBeenCalled();
  });

  it('consulta MatrixAuthorizationService para INQUIRY.CONVERT_TO_RESERVATION y RESERVATION.CREATE', async () => {
    const { handler, matrixAuth } = build();

    await handler.execute(command());

    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith(ORG, 'role-FRONT_OFFICE', 'INQUIRY', 'CONVERT_TO_RESERVATION', expect.anything());
    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith(ORG, 'role-FRONT_OFFICE', 'RESERVATION', 'CREATE', expect.anything());
  });

  it('rechaza si el rol no tiene permiso RESERVATION.CREATE aunque tenga INQUIRY.CONVERT_TO_RESERVATION', async () => {
    const { handler, matrixAuth, transactions } = build();
    matrixAuth.assertAllowed.mockImplementation(async (_org, _role, module, action) => {
      if (module === 'RESERVATION' && action === 'CREATE') {
        throw new ForbiddenException();
      }
    });

    await expect(handler.execute(command())).rejects.toBeInstanceOf(ForbiddenException);
    expect(transactions.run).not.toHaveBeenCalled();
  });

  describe('BR-RES-005 / DAT-RES-001: coherencia channelMode y persistencia canComeToOffice/customerLocation', () => {
    it('rechaza PRESENCIAL si canComeToOffice es false (422 CHANNEL_MODE_MISMATCH)', async () => {
      const { handler } = build();
      const cmd = new ConvertToReservationCommand(
        'inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START, false, 'AYACUCHO',
      );

      await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ChannelModeMismatchError);
    });

    it('rechaza PRESENCIAL si customerLocation es FUERA_DE_AYACUCHO (422 CHANNEL_MODE_MISMATCH)', async () => {
      const { handler } = build();
      const cmd = new ConvertToReservationCommand(
        'inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START, true, 'FUERA_DE_AYACUCHO',
      );

      await expect(handler.execute(cmd)).rejects.toBeInstanceOf(ChannelModeMismatchError);
    });

    it('admite VIRTUAL cuando canComeToOffice es false y persiste ambos campos', async () => {
      const { handler, reservations, transactions } = build();
      const cmd = new ConvertToReservationCommand(
        'inq-1', 'uid-1', COMPANY, BRANCH, 2, 'VIRTUAL', START, false, 'FUERA_DE_AYACUCHO',
      );

      const result = await handler.execute(cmd);

      expect(reservations.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channelMode: 'VIRTUAL',
          canComeToOffice: false,
          customerLocation: 'FUERA_DE_AYACUCHO',
        }),
        transactions.tx,
      );
      expect(result.reservation.id).toBe('res-1');
    });

    it('admite PRESENCIAL cuando canComeToOffice es true y customerLocation es AYACUCHO, y persiste ambos campos', async () => {
      const { handler, reservations, transactions } = build();
      const cmd = new ConvertToReservationCommand(
        'inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START, true, 'AYACUCHO',
      );

      const result = await handler.execute(cmd);

      expect(reservations.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channelMode: 'PRESENCIAL',
          canComeToOffice: true,
          customerLocation: 'AYACUCHO',
        }),
        transactions.tx,
      );
      expect(result.reservation.id).toBe('res-1');
    });

    it('bloquea la conversión a reserva si el vehículo tiene pendientes o incidentes graves', async () => {
      const { handler } = build({
        availabilityService: {
          checkAvailability: jest.fn().mockResolvedValue({
            available: false,
            primaryMessage: 'No disponible: Formato 01 (FIVI) vencido desde 20/11/2026',
            blockingReasons: ['No disponible: Formato 01 (FIVI) vencido desde 20/11/2026'],
            blockingIncidentId: null,
          }),
        },
      });
      const cmd = command();

      await expect(handler.execute(cmd)).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
          detail: 'No disponible: Formato 01 (FIVI) vencido desde 20/11/2026',
        }),
      });
    });
  });

  describe('manejo de conflictos de concurrencia en la transacción', () => {
    it('captura error de concurrencia Prisma P2034 y lo devuelve como conflicto de negocio InquiryAlreadyConvertedError (409)', async () => {
      const { handler, transactions } = build();
      const p2034Error = Object.assign(new Error('Transaction failed due to a write conflict or a deadlock.'), { code: 'P2034' });
      transactions.run.mockRejectedValue(p2034Error);

      const cmd = new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START);

      await expect(handler.execute(cmd)).rejects.toBeInstanceOf(InquiryAlreadyConvertedError);
      await expect(handler.execute(cmd)).rejects.toMatchObject({
        code: 'INQUIRY_ALREADY_CONVERTED',
        httpStatus: 409,
      });
    });

    it('captura violación de unicidad Prisma P2002 cuando meta.target incluye inquiry_id y lo devuelve como InquiryAlreadyConvertedError (409)', async () => {
      const { handler, transactions } = build();
      const p2002Error = Object.assign(new Error('Unique constraint failed on the fields: (inquiry_id)'), {
        code: 'P2002',
        meta: { target: ['inquiry_id'] },
      });
      transactions.run.mockRejectedValue(p2002Error);

      const cmd = new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START);

      await expect(handler.execute(cmd)).rejects.toBeInstanceOf(InquiryAlreadyConvertedError);
      await expect(handler.execute(cmd)).rejects.toMatchObject({
        code: 'INQUIRY_ALREADY_CONVERTED',
        httpStatus: 409,
      });
    });

    it('captura violación de unicidad Prisma P2002 cuando meta.target incluye el nombre del índice reservations_inquiry_id_key -> 409', async () => {
      const { handler, transactions } = build();
      const p2002Error = Object.assign(new Error('Unique constraint failed on the constraint: reservations_inquiry_id_key'), {
        code: 'P2002',
        meta: { target: 'reservations_inquiry_id_key' },
      });
      transactions.run.mockRejectedValue(p2002Error);

      const cmd = new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START);

      await expect(handler.execute(cmd)).rejects.toBeInstanceOf(InquiryAlreadyConvertedError);
    });

    it('relanza el error original sin cambios cuando Prisma P2002 corresponde a otro campo (target diferente)', async () => {
      const { handler, transactions } = build();
      const customP2002 = Object.assign(new Error('Unique constraint failed on the fields: (code)'), {
        code: 'P2002',
        meta: { target: ['code'] },
      });
      transactions.run.mockRejectedValue(customP2002);

      const cmd = new ConvertToReservationCommand('inq-1', 'uid-1', COMPANY, BRANCH, 2, 'PRESENCIAL', START);

      await expect(handler.execute(cmd)).rejects.toBe(customP2002);
    });
  });
});

