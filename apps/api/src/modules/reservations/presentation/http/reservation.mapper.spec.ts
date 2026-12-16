import { toReservationResponse } from './reservation.mapper';
import { ReservationRecord } from '../../application/ports/reservation-repository.port';
import { ReservationSaleResolutionRecord } from '../../domain/reservation-sale-resolution';

function record(overrides: Partial<ReservationRecord> = {}): ReservationRecord {
  return {
    id: 'res-1', organizationId: 'org-1', operatingCompanyId: 'company-1', branchId: 'branch-1',
    inquiryId: null, customerId: 'cust-1', customerName: 'Maria', vehicleId: 'veh-1', vehiclePlate: 'AAA-111',
    vehicleLabel: 'Toyota Hilux - AAA-111', status: 'CONFIRMED', channelMode: 'PRESENCIAL',
    startAt: new Date('2026-10-20T14:00:00Z'), endAt: new Date('2026-10-22T14:00:00Z'),
    requiredPaymentAmount: '300.00', currency: 'PEN', paymentPolicyVersion: 1,
    paymentValidatedAt: new Date(), documentsCompletedAt: new Date(), confirmedAt: new Date(),
    createdAt: new Date('2026-10-01T00:00:00Z'), createdBy: 'uid-1', version: 2,
    ...overrides,
  };
}

describe('toReservationResponse', () => {
  it('startDatePassed (RES-08): false antes de startAt, true desde startAt', () => {
    expect(toReservationResponse(record(), { now: new Date('2026-10-20T13:59:59Z') }).startDatePassed).toBe(false);
    expect(toReservationResponse(record(), { now: new Date('2026-10-20T14:00:00Z') }).startDatePassed).toBe(true);
    expect(toReservationResponse(record(), { now: new Date('2026-10-21T00:00:00Z') }).startDatePassed).toBe(true);
  });

  it('omite saleResolution si no se consulto; null si nunca hubo venta; lo serializa si existe', () => {
    expect('saleResolution' in toReservationResponse(record())).toBe(false);
    expect(toReservationResponse(record(), { saleResolution: null }).saleResolution).toBeNull();

    const resolution: ReservationSaleResolutionRecord = {
      id: 'rs-1', reservationId: 'res-1', reason: 'VEHICLE_SOLD', status: 'REJECTED', originalVehicleId: 'veh-1',
      offeredVehicle: { id: 'veh-2', plate: 'BBB-222', label: 'Kia Rio - BBB-222' }, offerNote: 'Fotos enviadas',
      flaggedBy: 'uid-1', flaggedAt: new Date('2026-10-13T10:00:00Z'), alternativeVehicleId: null,
      refundStatus: 'PENDING_TRANSFER', resolutionNote: null, resolvedBy: 'uid-2', resolvedAt: new Date('2026-10-13T12:00:00Z'),
    };
    expect(toReservationResponse(record({ status: 'CANCELLED' }), { saleResolution: resolution }).saleResolution).toEqual({
      id: 'rs-1', status: 'REJECTED', reason: 'VEHICLE_SOLD',
      offeredVehicle: { id: 'veh-2', plate: 'BBB-222', label: 'Kia Rio - BBB-222' }, offerNote: 'Fotos enviadas',
      flaggedAt: '2026-10-13T10:00:00.000Z', alternativeVehicleId: null, refundStatus: 'PENDING_TRANSFER',
      transferVoucher: null, transferredAt: null, transferredBy: null,
      resolutionNote: null, resolvedAt: '2026-10-13T12:00:00.000Z',
    });
  });

  it('DEC-ALQ-VEHDATA-001: expone vehicleWarnings (vacio por defecto; los del record si hay datos faltantes del vehiculo)', () => {
    expect(toReservationResponse(record()).vehicleWarnings).toEqual([]);
    const warning = { code: 'VEHICLE_FUEL_PRICE_MISSING' as const, field: 'fuelPrice' as const, message: 'x' };
    expect(toReservationResponse(record({ vehicleWarnings: [warning] })).vehicleWarnings).toEqual([warning]);
  });

  it('DAT-RES-001 / BR-RES-005: expone canComeToOffice y customerLocation (null por defecto o valores asignados)', () => {
    const defaultResp = toReservationResponse(record());
    expect(defaultResp.canComeToOffice).toBeNull();
    expect(defaultResp.customerLocation).toBeNull();

    const customResp = toReservationResponse(record({ canComeToOffice: true, customerLocation: 'AYACUCHO' }));
    expect(customResp.canComeToOffice).toBe(true);
    expect(customResp.customerLocation).toBe('AYACUCHO');

    const virtualResp = toReservationResponse(record({ canComeToOffice: false, customerLocation: 'FUERA_DE_AYACUCHO' }));
    expect(virtualResp.canComeToOffice).toBe(false);
    expect(virtualResp.customerLocation).toBe('FUERA_DE_AYACUCHO');
  });

  it('HU-04 / BDD-RES-001: mapea requirements remotos (isRemote, signedAcceptanceUploaded, captura de video visto) y missingRequirements', () => {
    const presencialResp = toReservationResponse(record({ channelMode: 'PRESENCIAL', customerLocation: 'AYACUCHO', canComeToOffice: true }));
    expect(presencialResp.requirements.isRemote).toBe(false);
    expect(presencialResp.missingRequirements).not.toContain('VIDEO_360');
    expect(presencialResp.missingRequirements).not.toContain('SIGNED_ACCEPTANCE');

    const remoteResp = toReservationResponse(record({
      status: 'DRAFT',
      channelMode: 'VIRTUAL',
      videoSentConfirmationUploaded: false,
      signedAcceptanceUploaded: false,
    }));
    expect(remoteResp.requirements.isRemote).toBe(true);
    expect(remoteResp.requirements.video360Uploaded).toBe(false);
    expect(remoteResp.requirements.signedAcceptanceUploaded).toBe(false);
    expect(remoteResp.missingRequirements).toContain('VIDEO_SENT_CONFIRMATION');
    expect(remoteResp.missingRequirements).toContain('SIGNED_ACCEPTANCE');

    const remoteFulfilled = toReservationResponse(record({
      status: 'DRAFT',
      channelMode: 'VIRTUAL',
      videoSentConfirmationUploaded: true,
      reservationContractUploaded: true,
      reservationPoliciesSigned: true,
      signedAcceptanceUploaded: true,
    }));
    expect(remoteFulfilled.requirements.isRemote).toBe(true);
    expect(remoteFulfilled.requirements.videoSentConfirmationUploaded).toBe(true);
    expect(remoteFulfilled.requirements.signedAcceptanceUploaded).toBe(true);
    expect(remoteFulfilled.missingRequirements).not.toContain('VIDEO_SENT_CONFIRMATION');
    expect(remoteFulfilled.missingRequirements).not.toContain('SIGNED_ACCEPTANCE');
  });

  it('T5: expone holdExpiresAt y holdChannel solo mientras el bloqueo está vigente en DRAFT sin pago', () => {
    const now = new Date('2026-12-02T15:10:00.000Z');
    const activeExpiry = new Date('2026-12-02T15:30:00.000Z');
    const expiredExpiry = new Date('2026-12-02T15:05:00.000Z');

    const activeDraft = toReservationResponse(
      record({
        status: 'DRAFT',
        paymentValidatedAt: null,
        holdExpiresAt: activeExpiry,
        holdChannel: 'PRESENCIAL',
      }),
      { now },
    );
    expect(activeDraft.holdExpiresAt).toBe(activeExpiry.toISOString());
    expect(activeDraft.holdChannel).toBe('PRESENCIAL');

    // Bloqueo vencido pero aún sin barrer -> holdExpiresAt null y holdExpiredAt con la fecha de vencimiento
    const expiredDraft = toReservationResponse(
      record({
        status: 'DRAFT',
        paymentValidatedAt: null,
        holdExpiresAt: expiredExpiry,
        holdChannel: 'PRESENCIAL',
      }),
      { now },
    );
    expect(expiredDraft.holdExpiresAt).toBeNull();
    expect(expiredDraft.holdChannel).toBeNull();
    expect(expiredDraft.holdExpiredAt).toBe(expiredExpiry.toISOString());

    // Bloqueo ya purgado con holdExpiredAt persistido -> expone holdExpiredAt
    const purgedDraft = toReservationResponse(
      record({
        status: 'DRAFT',
        paymentValidatedAt: null,
        holdExpiresAt: null,
        holdChannel: null,
        holdExpiredAt: expiredExpiry,
      }),
      { now },
    );
    expect(purgedDraft.holdExpiredAt).toBe(expiredExpiry.toISOString());
    expect(purgedDraft.holdReleasedReason).toBe('EXPIRED');

    // Borrador con pago registrado o reserva confirmada -> null
    const paidDraft = toReservationResponse(
      record({
        status: 'DRAFT',
        paymentValidatedAt: now,
        holdExpiresAt: activeExpiry,
        holdChannel: 'PRESENCIAL',
      }),
      { now },
    );
    expect(paidDraft.holdExpiresAt).toBeNull();
    expect(paidDraft.holdChannel).toBeNull();

    const confirmed = toReservationResponse(
      record({
        status: 'CONFIRMED',
        holdExpiresAt: activeExpiry,
        holdChannel: 'PRESENCIAL',
      }),
      { now },
    );
    expect(confirmed.holdExpiresAt).toBeNull();
    expect(confirmed.holdChannel).toBeNull();
  });

  it('R5: expone holdReleasedReason, holdMaxExpiresAt, holdExtensionsUsed, holdMaxMinutes y requirements.missingDocuments', () => {
    const holdCreated = new Date('2026-12-03T14:00:00.000Z');
    const now = new Date('2026-12-03T14:15:00.000Z');
    const activeExpiry = new Date('2026-12-03T14:30:00.000Z');
    const expiredExpiry = new Date('2026-12-03T14:10:00.000Z');

    // 1. Hold presencial activo: tope 60 min (15:00Z), 0 ampliaciones usadas, holdReleasedReason = null
    const activePresencial = toReservationResponse(
      record({
        status: 'DRAFT',
        channelMode: 'PRESENCIAL',
        paymentValidatedAt: null,
        documentsCompletedAt: null,
        holdCreatedAt: holdCreated,
        holdExpiresAt: activeExpiry,
        holdChannel: 'PRESENCIAL',
        holdExtendedCount: 0,
      }),
      { now },
    );
    expect(activePresencial.holdReleasedReason).toBeNull();
    expect(activePresencial.holdMaxMinutes).toBe(60);
    expect(activePresencial.holdMaxExpiresAt).toBe('2026-12-03T15:00:00.000Z');
    expect(activePresencial.holdExtensionsUsed).toBe(0);
    expect(activePresencial.requirements.missingDocuments).toEqual(['CUSTOMER_DOCUMENT', 'RESERVATION_CONTRACT', 'RESERVATION_POLICIES_SIGNED']);

    // 2. Pago registrado en borrador: libera hold con holdReleasedReason = PAYMENT_REGISTERED
    const paidDraft = toReservationResponse(
      record({
        status: 'DRAFT',
        paymentValidatedAt: now,
        documentsCompletedAt: null,
        holdExpiresAt: null,
        holdChannel: null,
      }),
      { now },
    );
    expect(paidDraft.holdExpiresAt).toBeNull();
    expect(paidDraft.holdReleasedReason).toBe('PAYMENT_REGISTERED');
    expect(paidDraft.holdMaxExpiresAt).toBeNull();
    expect(paidDraft.holdExtensionsUsed).toBeNull();
    expect(paidDraft.holdMaxMinutes).toBeNull();

    // 3. Borrador sin pago y hold vencido (o purgado): holdReleasedReason = EXPIRED
    const expiredDraft = toReservationResponse(
      record({
        status: 'DRAFT',
        paymentValidatedAt: null,
        holdExpiresAt: expiredExpiry,
        holdChannel: 'PRESENCIAL',
      }),
      { now },
    );
    expect(expiredDraft.holdExpiresAt).toBeNull();
    expect(expiredDraft.holdReleasedReason).toBe('EXPIRED');

    // 4. Reserva confirmada: holdReleasedReason = CONFIRMED; remota sin documentos lista los 3 faltantes
    const confirmedResp = toReservationResponse(record({ status: 'CONFIRMED' }), { now });
    expect(confirmedResp.holdReleasedReason).toBe('CONFIRMED');
    expect(confirmedResp.requirements.missingDocuments).toEqual([]);

    const remoteMissingDocs = toReservationResponse(
      record({
        status: 'DRAFT',
        channelMode: 'VIRTUAL',
        paymentValidatedAt: null,
        documentsCompletedAt: null,
        videoSentConfirmationUploaded: false,
        signedAcceptanceUploaded: false,
      }),
      { now },
    );
    expect(remoteMissingDocs.requirements.missingDocuments).toEqual([
      'CUSTOMER_DOCUMENT',
      'RESERVATION_CONTRACT',
      'RESERVATION_POLICIES_SIGNED',
      'VIDEO_SENT_CONFIRMATION',
      'SIGNED_ACCEPTANCE',
    ]);
  });
});
