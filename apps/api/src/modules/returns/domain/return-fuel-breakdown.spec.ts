import { buildFuelPenaltyBreakdown } from './return-fuel-breakdown';

describe('buildFuelPenaltyBreakdown (O-69)', () => {
  it('desglosa S/ 200 = 8 lineas x S/ 25 desde el RNC', () => {
    expect(buildFuelPenaltyBreakdown({ deliveryLines: 16, returnLines: 8, pricePerLine: 25 })).toEqual({
      source: 'RNC_LINES',
      deliveryLines: 16,
      returnLines: 8,
      missingLines: 8,
      pricePerLine: 25,
      totalAmount: 200,
    });
  });

  it('sin faltante la multa es 0 aunque no haya precio por linea', () => {
    expect(buildFuelPenaltyBreakdown({ deliveryLines: 10, returnLines: 12, pricePerLine: null })).toMatchObject({
      source: 'RNC_LINES',
      missingLines: 0,
      totalAmount: 0,
    });
  });

  it('con faltante y sin precio por linea el total es null (no lanza)', () => {
    expect(buildFuelPenaltyBreakdown({ deliveryLines: 16, returnLines: 8, pricePerLine: null })).toMatchObject({
      source: 'RNC_LINES',
      missingLines: 8,
      totalAmount: null,
    });
  });

  it('la multa registrada a mano manda sobre el RNC pero conserva las lineas', () => {
    expect(buildFuelPenaltyBreakdown({ manualAmount: 120, deliveryLines: 16, returnLines: 8, pricePerLine: 25 })).toMatchObject({
      source: 'MANUAL',
      missingLines: 8,
      totalAmount: 120,
    });
  });

  it('sin lecturas usa el nivel de recepcion, y sin nada es NONE con 0', () => {
    expect(buildFuelPenaltyBreakdown({ deliveryLines: null, returnLines: null, fuelLevelAtReturn: 'HALF', pricePerLine: 25 })).toMatchObject({
      source: 'RECEPTION_LEVEL',
      missingLines: null,
      totalAmount: 50,
    });
    expect(buildFuelPenaltyBreakdown({ deliveryLines: null, returnLines: null })).toMatchObject({ source: 'NONE', totalAmount: 0 });
  });
});
