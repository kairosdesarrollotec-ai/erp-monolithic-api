import { buildDepositSettlementPlan } from './return-settlement';
import { InvalidFinancialSettlementError } from './return-errors';

describe('buildDepositSettlementPlan (BR-DEV-001 / BR-DEV-011)', () => {
  it('devolución total de la garantía -> RETURNED con un ajuste RELEASE', () => {
    const plan = buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 500, retainedAmount: 0, immobilizationTotal: 0 });
    expect(plan.status).toBe('RETURNED');
    expect(plan.adjustments).toEqual([expect.objectContaining({ type: 'RELEASE', amount: 500 })]);
  });

  it('retención parcial -> PARTIALLY_RETAINED con RELEASE + DISCOUNT', () => {
    const plan = buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 320, retainedAmount: 180, immobilizationTotal: 0 });
    expect(plan.status).toBe('PARTIALLY_RETAINED');
    expect(plan.adjustments.map((a) => [a.type, a.amount])).toEqual([
      ['RELEASE', 320],
      ['DISCOUNT', 180],
    ]);
  });

  it('retención total -> RETAINED con FULL_RETENTION (neto de cargos de paralización ya imputados)', () => {
    const plan = buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 0, retainedAmount: 500, immobilizationTotal: 200 });
    expect(plan.status).toBe('RETAINED');
    expect(plan.adjustments).toEqual([expect.objectContaining({ type: 'FULL_RETENTION', amount: 300 })]);
  });

  it('retención igual a los cargos de paralización no duplica ajustes', () => {
    const plan = buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 400, retainedAmount: 100, immobilizationTotal: 100 });
    expect(plan.adjustments.map((a) => a.type)).toEqual(['RELEASE']);
    expect(plan.status).toBe('PARTIALLY_RETAINED');
  });

  it('reembolso + retención distinto de la garantía -> InvalidFinancialSettlementError', () => {
    expect(() =>
      buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 300, retainedAmount: 100, immobilizationTotal: 0 }),
    ).toThrow(InvalidFinancialSettlementError);
  });

  it('retención menor a los cargos de paralización ya imputados -> InvalidFinancialSettlementError', () => {
    expect(() =>
      buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 450, retainedAmount: 50, immobilizationTotal: 100 }),
    ).toThrow(InvalidFinancialSettlementError);
  });

  it('retención menor a la multa de combustible -> InvalidFinancialSettlementError específico', () => {
    expect(() =>
      buildDepositSettlementPlan({
        originalAmount: 500,
        refundAmount: 450,
        retainedAmount: 50,
        immobilizationTotal: 0,
        fuelPenaltyAmount: 100,
      }),
    ).toThrow('Lo retenido (50.00) no cubre la multa por combustible (100.00).');
  });

  it('retención menor a retraso + combustible -> InvalidFinancialSettlementError distinguiendo cargos', () => {
    expect(() =>
      buildDepositSettlementPlan({
        originalAmount: 500,
        refundAmount: 400,
        retainedAmount: 100,
        immobilizationTotal: 0,
        lateChargeAmount: 60,
        fuelPenaltyAmount: 50,
      }),
    ).toThrow('Lo retenido (100.00) no cubre los cargos de retraso (60.00) y multa de combustible (50.00) (total: 110.00).');
  });

  it('retención que cubre multa de combustible y retraso -> éxito con desglose', () => {
    const plan = buildDepositSettlementPlan({
      originalAmount: 500,
      refundAmount: 350,
      retainedAmount: 150,
      immobilizationTotal: 0,
      lateChargeAmount: 50,
      fuelPenaltyAmount: 100,
    });
    expect(plan.status).toBe('PARTIALLY_RETAINED');
    expect(plan.adjustments.map((a) => [a.type, a.amount])).toEqual([
      ['RELEASE', 350],
      ['DISCOUNT', 150],
    ]);
  });

  it('sin faltante de combustible (fuelPenaltyAmount = 0) -> no exige retención extra', () => {
    const plan = buildDepositSettlementPlan({
      originalAmount: 500,
      refundAmount: 500,
      retainedAmount: 0,
      immobilizationTotal: 0,
      fuelPenaltyAmount: 0,
    });
    expect(plan.status).toBe('RETURNED');
  });

  it('BR-DEV-GAR-006: lo retenido debe cubrir también los descuentos manuales de la revisión previa', () => {
    expect(() =>
      buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 450, retainedAmount: 50, immobilizationTotal: 0, manualDeductionsAmount: 80 }),
    ).toThrow(/descuentos manuales/);
    const plan = buildDepositSettlementPlan({ originalAmount: 500, refundAmount: 420, retainedAmount: 80, immobilizationTotal: 0, manualDeductionsAmount: 80 });
    expect(plan.status).toBe('PARTIALLY_RETAINED');
  });
});
