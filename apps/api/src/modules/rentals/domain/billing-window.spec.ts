import { resolveBillingWindow } from './billing-window';
import { computeRentalCosts } from './rental-file-rules';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-07T18:00:00.000Z');
const vehicle = { dailyRate: 300, rateNormal: 300, ratePlus: null, rateLibre: null };

describe('resolveBillingWindow (N17)', () => {
  it('alquiler directo sin fechas usa los días de la cotización', () => {
    const w = resolveBillingWindow({ startAt: null, expectedEndAt: null, estimatedDays: 2, fallbackStartAt: now });
    expect(w.startAt).toEqual(now);
    expect(w.expectedEndAt).toEqual(new Date(now.getTime() + 2 * DAY));
    const costs = computeRentalCosts({ planCode: 'NORMAL', vehicle, startAt: w.startAt, expectedEndAt: w.expectedEndAt, airportServiceAmount: null, lateFee: null, fuelPenalty: null });
    expect(costs.daysCount).toBe(2);
    expect(costs.rentalTotal).toBe(600);
  });

  it('respeta las fechas del alquiler cuando existen', () => {
    const start = new Date('2026-12-20T09:00:00.000Z');
    const end = new Date('2026-12-23T09:00:00.000Z');
    const w = resolveBillingWindow({ startAt: start, expectedEndAt: end, estimatedDays: 9, fallbackStartAt: now });
    expect(w).toEqual({ startAt: start, expectedEndAt: end });
  });

  it('usa las fechas de la reserva antes que los días estimados', () => {
    const rs = new Date('2026-12-26T09:00:00.000Z');
    const re = new Date('2026-12-29T09:00:00.000Z');
    const w = resolveBillingWindow({
      startAt: null, expectedEndAt: null, reservationStartAt: rs, reservationEndAt: re, estimatedDays: 1, fallbackStartAt: now,
    });
    expect(w).toEqual({ startAt: rs, expectedEndAt: re });
  });

  it('sin fechas ni cotización deja el fin en null', () => {
    const w = resolveBillingWindow({ startAt: null, expectedEndAt: null, estimatedDays: null, fallbackStartAt: now });
    expect(w.expectedEndAt).toBeNull();
  });
});
