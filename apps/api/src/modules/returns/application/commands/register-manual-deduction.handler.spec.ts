import { ForbiddenException } from '@nestjs/common';
import { RegisterManualDeductionHandler } from './register-manual-deduction.handler';
import { RegisterManualDeductionCommand } from './register-manual-deduction.command';
import { InvalidManualDeductionError, ReturnNoDepositToSettleError, ReturnStateConflictError } from '../../domain/return-errors';
import { buildDeps, buildReturnRecord, FIXED_NOW } from '../../testing/return-test-fixtures';
import type { DepositReviewService } from '../services/deposit-review.service';

describe('RegisterManualDeductionHandler (BR-DEV-GAR-006)', () => {
  function build(options: { role?: 'GERENCIA' | 'CAMPO'; status?: 'SIN_DANOS' | 'INSPECCION'; depositRequired?: boolean; deposited?: number; totalDeductions?: number } = {}) {
    const deps = buildDeps({ role: options.role ?? 'GERENCIA' });
    const ret = buildReturnRecord({ status: options.status ?? 'SIN_DANOS', version: 3 });
    const create = jest.fn().mockImplementation(async ({ data }) => ({ id: 'ded-1', registeredAt: FIXED_NOW, ...data }));
    const tx = { depositReview: { findUnique: jest.fn().mockResolvedValue({ id: 'rev-1' }) }, depositManualDeduction: { create } };
    deps.transactionManager.run.mockImplementation(((work: (t: unknown) => Promise<unknown>) => work(tx)) as never);
    deps.returns.update.mockResolvedValue(ret);
    const review = {
      compute: jest.fn().mockResolvedValue({
        ret,
        depositRequired: options.depositRequired ?? true,
        depositedAmount: options.deposited ?? 500,
        response: { totalDeductionsAmount: options.totalDeductions ?? 0 },
      }),
    } as unknown as jest.Mocked<DepositReviewService>;
    const handler = new RegisterManualDeductionHandler(deps.access, deps.returns, review, deps.transactionManager, deps.clock, deps.auditRepository, deps.outboxRepository);
    return { deps, handler, create };
  }

  const cmd = (amount: number, reason = 'Limpieza profunda de tapizado', type: 'LIMPIEZA' | 'LLANTA' | 'OTROS' = 'LIMPIEZA') =>
    new RegisterManualDeductionCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 3, type, amount, reason);

  it('registra la deducción, sube la versión (If-Match), audita y emite el evento', async () => {
    const { deps, handler, create } = build();
    const item = await handler.execute(cmd(80));

    expect(item).toMatchObject({ id: 'ded-1', type: 'LIMPIEZA', amount: 80, registeredBy: 'uid-1' });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ reviewId: 'rev-1', amount: 80, type: 'LIMPIEZA' }) });
    expect(deps.returns.update).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 3 }), expect.anything());
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RETURN_MANUAL_DEDUCTION_REGISTERED' }),
      expect.anything(),
    );
    expect(deps.outboxRepository.publish).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'ManualDepositDeductionRegistered.v1' }),
      expect.anything(),
    );
  });

  it('rechaza monto no positivo y motivo menor a 3 caracteres', async () => {
    const { handler } = build();
    await expect(handler.execute(cmd(0))).rejects.toBeInstanceOf(InvalidManualDeductionError);
    await expect(handler.execute(cmd(10, 'ab'))).rejects.toBeInstanceOf(InvalidManualDeductionError);
  });

  it('no puede exceder la garantía depositada restante', async () => {
    const { handler, create } = build({ deposited: 300, totalDeductions: 250 });
    await expect(handler.execute(cmd(60))).rejects.toBeInstanceOf(InvalidManualDeductionError);
    expect(create).not.toHaveBeenCalled();
    await expect(build({ deposited: 300, totalDeductions: 250 }).handler.execute(cmd(50))).resolves.toBeDefined();
  });

  it('sin garantía (conductor de la empresa) no se registran descuentos', async () => {
    const { handler } = build({ depositRequired: false });
    await expect(handler.execute(cmd(10))).rejects.toBeInstanceOf(ReturnNoDepositToSettleError);
  });

  it('solo antes del cierre financiero (SIN_DANOS / CON_DANOS)', async () => {
    const { handler } = build({ status: 'INSPECCION' });
    await expect(handler.execute(cmd(10))).rejects.toBeInstanceOf(ReturnStateConflictError);
  });

  it('exige RETURN.CLOSE_FINANCIAL: un rol de campo recibe 403', async () => {
    const { handler } = build({ role: 'CAMPO' });
    await expect(handler.execute(cmd(10))).rejects.toBeInstanceOf(ForbiddenException);
  });
});
