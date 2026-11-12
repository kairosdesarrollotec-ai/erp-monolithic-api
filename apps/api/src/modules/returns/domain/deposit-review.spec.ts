import {
  allAutomaticChecksPassed,
  checksMissingDeduction,
  hasDuplicateAnswers,
  ManualAnswer,
  manualCheckStatus,
  missingManualAnswers,
  parseManualAnswers,
  remainingDepositReviewHours,
  summarizeDeposit,
} from './deposit-review';

const ok = { receptionComplete: true, receiptsValidated: true, evidenceComplete: true, noOpenIncidents: true, damagesResolved: true };
const answer = (checkKey: ManualAnswer['checkKey'], applies: boolean): ManualAnswer => ({ checkKey, applies });
const allNo: ManualAnswer[] = [answer('FUEL', false), answer('LATE_RETURN', false), answer('CLEANING', false), answer('TIRE', false), answer('OTHER', false)];

describe('deposit-review (BR-DEV-GAR-003..008)', () => {
  it('SC-DEV-GAR-001: los 5 puntos automáticos deben estar conformes', () => {
    expect(allAutomaticChecksPassed(ok)).toBe(true);
    for (const key of Object.keys(ok) as Array<keyof typeof ok>) {
      expect(allAutomaticChecksPassed({ ...ok, [key]: false })).toBe(false);
    }
  });

  it('detecta puntos manuales sin responder y respuestas duplicadas', () => {
    expect(missingManualAnswers(allNo)).toEqual([]);
    expect(missingManualAnswers(allNo.slice(0, 3))).toEqual(['TIRE', 'OTHER']);
    expect(hasDuplicateAnswers([...allNo, answer('FUEL', true)])).toBe(true);
    expect(hasDuplicateAnswers(allNo)).toBe(false);
  });

  it('BR-DEV-GAR-006: limpieza/llanta/otros "Aplica" exigen su deducción; combustible y retraso no', () => {
    const applies = [answer('FUEL', true), answer('LATE_RETURN', true), answer('CLEANING', true), answer('TIRE', true), answer('OTHER', false)];
    expect(checksMissingDeduction(applies, [])).toEqual(['CLEANING', 'TIRE']);
    expect(checksMissingDeduction(applies, ['LIMPIEZA'])).toEqual(['TIRE']);
    expect(checksMissingDeduction(applies, ['LIMPIEZA', 'LLANTA'])).toEqual([]);
    expect(checksMissingDeduction(allNo, [])).toEqual([]);
  });

  it('estado de cada punto manual: sin responder = PENDING', () => {
    expect(manualCheckStatus([], 'CLEANING')).toBe('PENDING');
    expect(manualCheckStatus([answer('CLEANING', true)], 'CLEANING')).toBe('APPLIES');
    expect(manualCheckStatus([answer('CLEANING', false)], 'CLEANING')).toBe('NOT_APPLIES');
  });

  it('parseManualAnswers descarta entradas inválidas del JSON persistido', () => {
    expect(parseManualAnswers(null)).toEqual([]);
    expect(parseManualAnswers([{ checkKey: 'FUEL', applies: true, amount: 25 }, { checkKey: 'X', applies: true }, 3])).toEqual([
      { checkKey: 'FUEL', applies: true, amount: 25, reason: null },
    ]);
  });

  it('BR-DEV-GAR-007: plazo de 24 h naturales desde la recepción, con piso en 0', () => {
    const received = new Date('2026-11-10T10:00:00.000Z');
    expect(remainingDepositReviewHours(null, received)).toBeNull();
    expect(remainingDepositReviewHours(received, new Date('2026-11-10T22:00:00.000Z'))).toBe(12);
    expect(remainingDepositReviewHours(received, new Date('2026-11-12T10:00:00.000Z'))).toBe(0);
  });

  it('SC-DEV-GAR-002: tope por garantía depositada y reembolso + retenido = depositado', () => {
    const full = summarizeDeposit({ contractAmount: 500, depositedAmount: 500, totalDeductionsAmount: 200 });
    expect(full).toEqual({ depositShortfall: 0, suggestedRefundAmount: 300, retainedAmount: 200 });

    const short = summarizeDeposit({ contractAmount: 500, depositedAmount: 300, totalDeductionsAmount: 100 });
    expect(short.depositShortfall).toBe(200);
    expect(short.suggestedRefundAmount + short.retainedAmount).toBe(300);

    const over = summarizeDeposit({ contractAmount: 500, depositedAmount: 300, totalDeductionsAmount: 999 });
    expect(over).toEqual({ depositShortfall: 200, suggestedRefundAmount: 0, retainedAmount: 300 });
  });
});
