import { formatPaymentSplitSummary } from './payment-split-summary';

describe('formatPaymentSplitSummary', () => {
  it('arma el texto con las dos partes (primer medio = total − segunda parte)', () => {
    expect(
      formatPaymentSplitSummary(300, 'PEN', 'YAPE', { amount: '100.00', method: 'EFECTIVO', operationNumber: null }),
    ).toBe('Pago dividido: Yape S/ 200.00 + Efectivo S/ 100.00');
  });

  it('devuelve null si el pago no es dividido', () => {
    expect(formatPaymentSplitSummary(300, 'PEN', 'YAPE', null)).toBeNull();
    expect(formatPaymentSplitSummary(300, 'PEN', null, { amount: '100.00', method: 'EFECTIVO' })).toBeNull();
  });

  it('devuelve null si la segunda parte no es válida', () => {
    expect(formatPaymentSplitSummary(300, 'PEN', 'YAPE', { amount: '300.00', method: 'EFECTIVO' })).toBeNull();
    expect(formatPaymentSplitSummary(300, 'PEN', 'YAPE', { amount: 'x', method: 'EFECTIVO' })).toBeNull();
  });
});
