import { ForbiddenException } from '@nestjs/common';
import { CompleteDepositReviewHandler } from './complete-deposit-review.handler';
import { CompleteDepositReviewCommand } from './complete-deposit-review.command';
import {
  DepositReviewAutomaticChecksFailedError,
  DepositReviewIncompleteError,
  ManualDeductionRequiredError,
  ReturnNoDepositToSettleError,
  ReturnStateConflictError,
} from '../../domain/return-errors';
import type { ManualAnswer } from '../../domain/deposit-review';
import { buildDeps, buildReturnRecord } from '../../testing/return-test-fixtures';
import type { DepositReviewService } from '../services/deposit-review.service';

const answer = (checkKey: ManualAnswer['checkKey'], applies: boolean): ManualAnswer => ({ checkKey, applies });
const allNo: ManualAnswer[] = [answer('FUEL', false), answer('LATE_RETURN', false), answer('CLEANING', false), answer('TIRE', false), answer('OTHER', false)];
const passing = { receptionComplete: true, receiptsValidated: true, evidenceComplete: true, noOpenIncidents: true, damagesResolved: true };

describe('CompleteDepositReviewHandler (BR-DEV-GAR-004 / 005, SC-DEV-GAR-001)', () => {
  function build(options: { role?: 'PLATFORM_ADMIN' | 'GERENCIA' | 'CAMPO'; automatic?: typeof passing; deductionTypes?: string[]; depositRequired?: boolean; status?: 'SIN_DANOS' | 'INSPECCION' } = {}) {
    const deps = buildDeps({ role: options.role ?? 'PLATFORM_ADMIN' });
    const ret = buildReturnRecord({ status: options.status ?? 'SIN_DANOS', rentalId: 'rental-1', version: 5 });
    const upsert = jest.fn().mockResolvedValue({ id: 'rev-1' });
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const tx = { depositReview: { upsert }, depositManualDeduction: { updateMany } };
    deps.transactionManager.run.mockImplementation(((work: (t: unknown) => Promise<unknown>) => work(tx)) as never);
    deps.returns.update.mockResolvedValue(ret);
    const review = {
      compute: jest.fn().mockResolvedValue({
        ret,
        automatic: options.automatic ?? passing,
        deductions: (options.deductionTypes ?? []).map((type, i) => ({ id: `d${i}`, type, amount: 10 })),
        depositRequired: options.depositRequired ?? true,
        response: { reviewed: true, canRelease: true },
      }),
    } as unknown as jest.Mocked<DepositReviewService>;
    const handler = new CompleteDepositReviewHandler(deps.access, deps.returns, review, deps.transactionManager, deps.clock, deps.auditRepository, deps.outboxRepository);
    return { deps, handler, upsert, updateMany, review };
  }

  const cmd = (answers: ManualAnswer[]) => new CompleteDepositReviewCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 5, answers, 'todo conforme');

  it('SC-DEV-GAR-001.01: con todo conforme registra quién y cuándo, audita y emite DepositReviewCompleted', async () => {
    const { deps, handler, upsert, updateMany } = build();
    const response = await handler.execute(cmd(allNo));

    expect(response).toMatchObject({ reviewed: true, canRelease: true });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ reviewed: true, reviewedBy: 'uid-1', canRelease: true, notes: 'todo conforme' }),
      }),
    );
    expect(updateMany).toHaveBeenCalled();
    expect(deps.returns.update).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 5 }), expect.anything());
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RETURN_DEPOSIT_REVIEW_COMPLETED' }),
      expect.anything(),
    );
    expect(deps.outboxRepository.publish).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'DepositReviewCompleted.v1' }), expect.anything());
  });

  it('SC-DEV-GAR-001.02: un punto automático sin cumplir bloquea la revisión', async () => {
    const { handler, upsert } = build({ automatic: { ...passing, evidenceComplete: false } });
    await expect(handler.execute(cmd(allNo))).rejects.toBeInstanceOf(DepositReviewAutomaticChecksFailedError);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('SC-DEV-GAR-001.03: puntos manuales sin responder = DEPOSIT_REVIEW_INCOMPLETE', async () => {
    const { handler } = build();
    await expect(handler.execute(cmd(allNo.slice(0, 4)))).rejects.toBeInstanceOf(DepositReviewIncompleteError);
  });

  it('SC-DEV-GAR-001.04: "Aplica" en limpieza sin deducción registrada = MANUAL_DEDUCTION_REQUIRED', async () => {
    const answers = allNo.map((a) => (a.checkKey === 'CLEANING' ? answer('CLEANING', true) : a));
    await expect(build().handler.execute(cmd(answers))).rejects.toBeInstanceOf(ManualDeductionRequiredError);
    await expect(build({ deductionTypes: ['LIMPIEZA'] }).handler.execute(cmd(answers))).resolves.toBeDefined();
  });

  it('SC-DEV-GAR-002.04: con conductor de la empresa no hay garantía que revisar', async () => {
    await expect(build({ depositRequired: false }).handler.execute(cmd(allNo))).rejects.toBeInstanceOf(ReturnNoDepositToSettleError);
  });

  it('solo antes del cierre financiero (SIN_DANOS / CON_DANOS)', async () => {
    await expect(build({ status: 'INSPECCION' }).handler.execute(cmd(allNo))).rejects.toBeInstanceOf(ReturnStateConflictError);
  });

  it('exige RETURN.REVIEW_DEPOSIT_RELEASE: Campo y Finanzas no la tienen por defecto (403)', async () => {
    await expect(build({ role: 'CAMPO' }).handler.execute(cmd(allNo))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build({ role: 'FINANZAS' }).handler.execute(cmd(allNo))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
