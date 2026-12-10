import { buildRentalChargeBreakdown, formatBreakdownLinesSummary } from './rental-charge-breakdown';

describe('buildRentalChargeBreakdown (H-P1b)', () => {
  it('alquiler con conductor de la empresa suma la línea SERVICIO_CONDUCTOR y arma el resumen detallado', () => {
    const result = buildRentalChargeBreakdown({
      currency: 'PEN',
      rentalDailyRate: 300,
      days: 2,
      rentalSubtotal: 600,
      companyDriver: {
        dailyRate: 80,
        days: 2,
        subtotal: 160,
        registeredBy: 'uid-1',
        registeredAt: '2026-12-10T10:00:00.000Z',
      },
      reservationCreditApplied: 0,
    });

    expect(result.rentalSubtotal).toBe(600);
    expect(result.companyDriverSubtotal).toBe(160);
    expect(result.reservationCreditApplied).toBe(0);
    expect(result.totalExpected).toBe(760);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[1]).toMatchObject({
      concepto: 'SERVICIO_CONDUCTOR',
      dailyRate: 80,
      days: 2,
      subtotal: 160,
      registeredBy: 'uid-1',
    });
    expect(result.summaryText).toBe(
      'Alquiler S/ 600.00 · Servicio de conductor S/ 160.00 (S/ 80.00 × 2 días) · Total cobrado S/ 760.00',
    );
  });

  it('con conductor de la empresa y reserva aplicada descuenta la reserva del total', () => {
    const result = buildRentalChargeBreakdown({
      currency: 'PEN',
      rentalDailyRate: 300,
      days: 2,
      rentalSubtotal: 600,
      companyDriver: { dailyRate: 80, days: 2, subtotal: 160 },
      reservationCreditApplied: 300,
    });

    expect(result.totalExpected).toBe(460);
    expect(result.lines.map((l) => l.concepto)).toEqual(['ALQUILER', 'SERVICIO_CONDUCTOR', 'RESERVA_APLICADA']);
    expect(result.summaryText).toBe(
      'Alquiler S/ 600.00 · Servicio de conductor S/ 160.00 (S/ 80.00 × 2 días) · Reserva aplicada − S/ 300.00 · Total cobrado S/ 460.00',
    );
  });

  it('sin conductor de la empresa no incluye la línea SERVICIO_CONDUCTOR', () => {
    const result = buildRentalChargeBreakdown({
      currency: 'PEN',
      rentalDailyRate: 300,
      days: 2,
      rentalSubtotal: 600,
      companyDriver: null,
    });

    expect(result.companyDriverSubtotal).toBe(0);
    expect(result.totalExpected).toBe(600);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].concepto).toBe('ALQUILER');
    expect(formatBreakdownLinesSummary(result.lines, 600, 'PEN')).toBe(
      'Alquiler S/ 600.00 · Total cobrado S/ 600.00',
    );
  });
});
