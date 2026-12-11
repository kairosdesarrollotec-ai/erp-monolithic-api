import {
  computeExtendedHoldExpiry,
  computeInitialHoldExpiry,
  DEFAULT_HOLD_PRESENCIAL_MAX_TOTAL_MINUTES,
  DEFAULT_HOLD_PRESENCIAL_MINUTES,
  DEFAULT_HOLD_REMOTO_MINUTES,
  getReservationHoldConfig,
  resolveHoldChannel,
} from './reservation-hold';
import { HoldExtensionLimitExceededError } from './reservation-errors';

const T0 = new Date('2026-12-02T15:00:00.000Z');

describe('reservation-hold (T5)', () => {
  it('resolveHoldChannel: PRESENCIAL (incluido borrador telefónico que va a oficina) vs REMOTO (VIRTUAL / fuera / no puede acudir)', () => {
    expect(resolveHoldChannel({ channelMode: 'PRESENCIAL', canComeToOffice: true, customerLocation: 'AYACUCHO' })).toBe('PRESENCIAL');
    expect(resolveHoldChannel({ channelMode: 'PRESENCIAL' })).toBe('PRESENCIAL');
    expect(resolveHoldChannel({ channelMode: 'VIRTUAL' })).toBe('REMOTO');
    expect(resolveHoldChannel({ channelMode: 'PRESENCIAL', canComeToOffice: false })).toBe('REMOTO');
    expect(resolveHoldChannel({ channelMode: 'PRESENCIAL', customerLocation: 'FUERA_DE_AYACUCHO' })).toBe('REMOTO');
  });

  it('calcula 30 min para PRESENCIAL (ej. borrador telefónico abandonado) y 2 h para REMOTO', () => {
    expect(computeInitialHoldExpiry('PRESENCIAL', T0).toISOString()).toBe('2026-12-02T15:30:00.000Z');
    expect(computeInitialHoldExpiry('REMOTO', T0).toISOString()).toBe('2026-12-02T17:00:00.000Z');
  });

  it('respeta constantes configurables por variables de entorno y fallback seguro', () => {
    expect(getReservationHoldConfig({})).toEqual({
      presencialMinutes: DEFAULT_HOLD_PRESENCIAL_MINUTES,
      presencialMaxTotalMinutes: DEFAULT_HOLD_PRESENCIAL_MAX_TOTAL_MINUTES,
      remotoMinutes: DEFAULT_HOLD_REMOTO_MINUTES,
    });

    expect(
      getReservationHoldConfig({
        RESERVATION_HOLD_PRESENCIAL_MINUTES: '20',
        RESERVATION_HOLD_PRESENCIAL_MAX_TOTAL_MINUTES: '45',
        RESERVATION_HOLD_REMOTO_MINUTES: '90',
      }),
    ).toEqual({
      presencialMinutes: 20,
      presencialMaxTotalMinutes: 45,
      remotoMinutes: 90,
    });
  });

  it('ampliación presencial: permite llegar exactamente hasta 60 min totales y rechaza excederlos con 422 HOLD_EXTENSION_LIMIT_EXCEEDED', () => {
    const initialExpiry = computeInitialHoldExpiry('PRESENCIAL', T0); // T0 + 30m

    const first = computeExtendedHoldExpiry({
      channel: 'PRESENCIAL',
      holdCreatedAt: T0,
      currentExpiresAt: initialExpiry,
      additionalMinutes: 30,
    });
    expect(first.newExpiresAt.toISOString()).toBe('2026-12-02T16:00:00.000Z');
    expect(first.appliedMinutes).toBe(30);

    expect(() =>
      computeExtendedHoldExpiry({
        channel: 'PRESENCIAL',
        holdCreatedAt: T0,
        currentExpiresAt: first.newExpiresAt,
        additionalMinutes: 1,
      }),
    ).toThrow(HoldExtensionLimitExceededError);

    try {
      computeExtendedHoldExpiry({
        channel: 'PRESENCIAL',
        holdCreatedAt: T0,
        currentExpiresAt: initialExpiry,
        additionalMinutes: 31,
      });
      fail('Debió lanzar HoldExtensionLimitExceededError');
    } catch (error) {
      expect(error).toBeInstanceOf(HoldExtensionLimitExceededError);
      expect((error as HoldExtensionLimitExceededError).httpStatus).toBe(422);
      expect((error as HoldExtensionLimitExceededError).code).toBe('HOLD_EXTENSION_LIMIT_EXCEEDED');
    }
  });

  it('ampliación remota (2 h): siempre rechaza con 422 HOLD_EXTENSION_LIMIT_EXCEEDED', () => {
    const remoteExpiry = computeInitialHoldExpiry('REMOTO', T0);
    expect(() =>
      computeExtendedHoldExpiry({
        channel: 'REMOTO',
        holdCreatedAt: T0,
        currentExpiresAt: remoteExpiry,
        additionalMinutes: 15,
      }),
    ).toThrow(HoldExtensionLimitExceededError);
  });
});
