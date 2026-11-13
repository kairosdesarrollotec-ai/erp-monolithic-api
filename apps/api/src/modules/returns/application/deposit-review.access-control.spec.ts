import { ForbiddenException } from '@nestjs/common';
import { CompleteDepositReviewHandler } from './commands/complete-deposit-review.handler';
import { CompleteDepositReviewCommand } from './commands/complete-deposit-review.command';
import { RegisterManualDeductionHandler } from './commands/register-manual-deduction.handler';
import { RegisterManualDeductionCommand } from './commands/register-manual-deduction.command';
import { GetDepositReviewHandler } from './queries/get-deposit-review.handler';
import { GetDepositReviewQuery } from './queries/get-deposit-review.query';
import type { DepositReviewService } from './services/deposit-review.service';
import { ReturnNotFoundError, ReturnVersionConflictError } from '../domain/return-errors';
import type { ManualAnswer } from '../domain/deposit-review';
import type { WorkerRole } from '../../users/domain/worker-role';
import { buildDeps, buildReturnRecord, FIXED_NOW, TEST_SCOPE } from '../testing/return-test-fixtures';

/**
 * REQ-VR-13 - control de acceso y aislamiento de los tres endpoints de la revisión previa de garantía:
 * 403 por permiso (RETURN.READ / RETURN.REVIEW_DEPOSIT_RELEASE / RETURN.CLOSE_FINANCIAL), 403 por empresa/sede ajena,
 * 404 por devolución fuera del alcance y 412 por versión desfasada. Nada se escribe cuando el acceso se rechaza.
 */

const answers: ManualAnswer[] = ['FUEL', 'LATE_RETURN', 'CLEANING', 'TIRE', 'OTHER'].map((checkKey) => ({
  checkKey: checkKey as ManualAnswer['checkKey'],
  applies: false,
}));
const passing = { receptionComplete: true, receiptsValidated: true, evidenceComplete: true, noOpenIncidents: true, damagesResolved: true };

function build(role: WorkerRole) {
  const deps = buildDeps({ role });
  const ret = buildReturnRecord({ status: 'SIN_DANOS', version: 4 });
  const upsert = jest.fn().mockResolvedValue({ id: 'rev-1' });
  const updateMany = jest.fn().mockResolvedValue({ count: 0 });
  const create = jest.fn().mockImplementation(async ({ data }) => ({ id: 'ded-1', registeredAt: FIXED_NOW, ...data }));
  const tx = {
    depositReview: { upsert, findUnique: jest.fn().mockResolvedValue(null) },
    depositManualDeduction: { updateMany, create },
  };
  deps.transactionManager.run.mockImplementation(((work: (t: unknown) => Promise<unknown>) => work(tx)) as never);
  deps.returns.update.mockResolvedValue(ret);
  const review = {
    compute: jest.fn().mockResolvedValue({
      ret,
      automatic: passing,
      deductions: [],
      depositRequired: true,
      depositedAmount: 500,
      response: { reviewed: true, canRelease: true, totalDeductionsAmount: 0 },
    }),
  } as unknown as jest.Mocked<DepositReviewService>;

  const getHandler = new GetDepositReviewHandler(deps.access, review, deps.clock);
  const completeHandler = new CompleteDepositReviewHandler(deps.access, deps.returns, review, deps.transactionManager, deps.clock, deps.auditRepository, deps.outboxRepository);
  const deductionHandler = new RegisterManualDeductionHandler(deps.access, deps.returns, review, deps.transactionManager, deps.clock, deps.auditRepository, deps.outboxRepository);
  return { deps, review, getHandler, completeHandler, deductionHandler, upsert, create };
}

const getQuery = (companyId = 'comp-1', branchId = 'branch-1') => new GetDepositReviewQuery('ret-1', 'uid-1', companyId, branchId);
const completeCmd = (version = 4, companyId = 'comp-1', branchId = 'branch-1') =>
  new CompleteDepositReviewCommand('ret-1', 'uid-1', companyId, branchId, version, answers);
const deductionCmd = (version = 4, companyId = 'comp-1', branchId = 'branch-1') =>
  new RegisterManualDeductionCommand('ret-1', 'uid-1', companyId, branchId, version, 'LIMPIEZA', 80, 'Interior sucio');

describe('Revisión previa de garantía - permisos (403)', () => {
  describe('GET deposit-review exige RETURN.READ', () => {
    it.each(['AUDITORIA', 'FINANZAS', 'CAMPO', 'GERENCIA', 'ADMINISTRACION', 'FRONT_OFFICE', 'PLATFORM_ADMIN'] as WorkerRole[])('%s puede consultar', async (role) => {
      const { getHandler } = build(role);
      await expect(getHandler.execute(getQuery())).resolves.toMatchObject({ reviewed: true });
    });

    it.each(['RRHH'] as WorkerRole[])('%s recibe 403 y no se calcula nada', async (role) => {
      const { getHandler, review } = build(role);
      await expect(getHandler.execute(getQuery())).rejects.toBeInstanceOf(ForbiddenException);
      expect(review.compute).not.toHaveBeenCalled();
    });
  });

  describe('POST complete-deposit-review exige RETURN.REVIEW_DEPOSIT_RELEASE', () => {
    it.each(['FINANZAS', 'ADMINISTRACION', 'CAMPO', 'FRONT_OFFICE', 'AUDITORIA', 'RRHH'] as WorkerRole[])('%s recibe 403 y no escribe', async (role) => {
      const { completeHandler, upsert, deps, review } = build(role);
      await expect(completeHandler.execute(completeCmd())).rejects.toBeInstanceOf(ForbiddenException);
      expect(review.compute).not.toHaveBeenCalled();
      expect(deps.returns.update).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
      expect(deps.auditRepository.recordRentalEvent).not.toHaveBeenCalled();
      expect(deps.outboxRepository.publish).not.toHaveBeenCalled();
    });

    it.each(['PLATFORM_ADMIN', 'GERENCIA'] as WorkerRole[])('%s (con el permiso) completa la revisión', async (role) => {
      const { completeHandler, upsert } = build(role);
      await expect(completeHandler.execute(completeCmd())).resolves.toMatchObject({ reviewed: true });
      expect(upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST register-manual-deduction exige RETURN.CLOSE_FINANCIAL', () => {
    it.each(['CAMPO', 'FRONT_OFFICE', 'AUDITORIA', 'RRHH'] as WorkerRole[])('%s recibe 403 y no escribe', async (role) => {
      const { deductionHandler, create, deps, review } = build(role);
      await expect(deductionHandler.execute(deductionCmd())).rejects.toBeInstanceOf(ForbiddenException);
      expect(review.compute).not.toHaveBeenCalled();
      expect(deps.returns.update).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
      expect(deps.auditRepository.recordRentalEvent).not.toHaveBeenCalled();
    });

    it.each(['FINANZAS', 'ADMINISTRACION', 'GERENCIA', 'PLATFORM_ADMIN'] as WorkerRole[])('%s registra el descuento', async (role) => {
      const { deductionHandler, create } = build(role);
      await expect(deductionHandler.execute(deductionCmd())).resolves.toMatchObject({ type: 'LIMPIEZA', amount: 80 });
      expect(create).toHaveBeenCalledTimes(1);
    });
  });
});

describe('Revisión previa de garantía - aislamiento por empresa/sede', () => {
  const foreignContext = () => new ForbiddenException({ code: 'WORK_CONTEXT_NOT_ASSIGNED', detail: 'El usuario no tiene asignada esa empresa/sede.' });

  it('usuario de otra empresa/sede: 403 en los tres endpoints, sin cálculo ni escritura', async () => {
    const { deps, review, getHandler, completeHandler, deductionHandler, create, upsert } = build('PLATFORM_ADMIN');
    deps.workContext.authorize.mockRejectedValue(foreignContext());

    await expect(getHandler.execute(getQuery('comp-OTRA', 'branch-OTRA'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(completeHandler.execute(completeCmd(4, 'comp-OTRA', 'branch-OTRA'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(deductionHandler.execute(deductionCmd(4, 'comp-OTRA', 'branch-OTRA'))).rejects.toBeInstanceOf(ForbiddenException);

    expect(deps.workContext.authorize).toHaveBeenCalledWith(expect.objectContaining({ firebaseUid: 'uid-1', companyId: 'comp-OTRA', branchId: 'branch-OTRA' }));
    expect(review.compute).not.toHaveBeenCalled();
    expect(deps.returns.update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(deps.auditRepository.recordRentalEvent).not.toHaveBeenCalled();
    expect(deps.outboxRepository.publish).not.toHaveBeenCalled();
  });

  it('el alcance (organización) sale de la asignación real del usuario, no del cuerpo de la solicitud', async () => {
    const { review, getHandler, completeHandler, deductionHandler } = build('PLATFORM_ADMIN');

    await getHandler.execute(getQuery());
    await completeHandler.execute(completeCmd());
    await deductionHandler.execute(deductionCmd());

    for (const call of review.compute.mock.calls) {
      expect(call[0]).toMatchObject({ returnId: 'ret-1', scope: TEST_SCOPE });
    }
    expect(review.compute).toHaveBeenCalledTimes(4);
  });

  it('devolución de otra empresa/sede (no existe en el alcance): 404 y no se escribe', async () => {
    const { review, getHandler, completeHandler, deductionHandler, deps, create, upsert } = build('PLATFORM_ADMIN');
    review.compute.mockRejectedValue(new ReturnNotFoundError('ret-1'));

    await expect(getHandler.execute(getQuery())).rejects.toMatchObject({ code: 'RETURN_NOT_FOUND', httpStatus: 404 });
    await expect(completeHandler.execute(completeCmd())).rejects.toMatchObject({ code: 'RETURN_NOT_FOUND', httpStatus: 404 });
    await expect(deductionHandler.execute(deductionCmd())).rejects.toMatchObject({ code: 'RETURN_NOT_FOUND', httpStatus: 404 });

    expect(deps.returns.update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('Revisión previa de garantía - concurrencia optimista (412)', () => {
  it('complete-deposit-review: versión desfasada -> 412 RETURN_VERSION_CONFLICT, sin registrar la revisión', async () => {
    const { completeHandler, deps, upsert } = build('PLATFORM_ADMIN');
    deps.returns.update.mockRejectedValue(new ReturnVersionConflictError());

    await expect(completeHandler.execute(completeCmd(1))).rejects.toMatchObject({ code: 'RETURN_VERSION_CONFLICT', httpStatus: 412 });
    expect(deps.returns.update).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 1 }), expect.anything());
    expect(upsert).not.toHaveBeenCalled();
    expect(deps.auditRepository.recordRentalEvent).not.toHaveBeenCalled();
    expect(deps.outboxRepository.publish).not.toHaveBeenCalled();
  });

  it('register-manual-deduction: versión desfasada -> 412, sin crear la deducción ni auditar', async () => {
    const { deductionHandler, deps, create } = build('FINANZAS');
    deps.returns.update.mockRejectedValue(new ReturnVersionConflictError());

    await expect(deductionHandler.execute(deductionCmd(1))).rejects.toMatchObject({ code: 'RETURN_VERSION_CONFLICT', httpStatus: 412 });
    expect(deps.returns.update).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 1 }), expect.anything());
    expect(create).not.toHaveBeenCalled();
    expect(deps.auditRepository.recordRentalEvent).not.toHaveBeenCalled();
    expect(deps.outboxRepository.publish).not.toHaveBeenCalled();
  });
});

describe('RegisterManualDeductionHandler - normalización de entrada', () => {
  it('redondea el monto a 2 decimales y recorta el motivo antes de guardar', async () => {
    const { deductionHandler, create } = build('FINANZAS');
    const command = new RegisterManualDeductionCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 4, 'OTROS', 80.456, '   Reparación menor   ');

    await deductionHandler.execute(command);

    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ amount: 80.46, reason: 'Reparación menor', type: 'OTROS', registeredBy: 'uid-1' }) });
  });

  it('acepta descuentos también con la devolución en CON_DANOS', async () => {
    const { deductionHandler, review, create } = build('FINANZAS');
    review.compute.mockResolvedValue({
      ret: buildReturnRecord({ status: 'CON_DANOS' }),
      depositRequired: true,
      depositedAmount: 500,
      response: { totalDeductionsAmount: 0 },
    } as never);

    await expect(deductionHandler.execute(deductionCmd())).resolves.toBeDefined();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('deducción exacta al restante (sin exceder) se acepta; un centavo más se rechaza', async () => {
    const exact = build('FINANZAS');
    exact.review.compute.mockResolvedValue({
      ret: buildReturnRecord({ status: 'SIN_DANOS' }),
      depositRequired: true,
      depositedAmount: 100,
      response: { totalDeductionsAmount: 20 },
    } as never);
    await expect(
      exact.deductionHandler.execute(new RegisterManualDeductionCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 4, 'LLANTA', 80, 'Llanta rota')),
    ).resolves.toBeDefined();

    const over = build('FINANZAS');
    over.review.compute.mockResolvedValue({
      ret: buildReturnRecord({ status: 'SIN_DANOS' }),
      depositRequired: true,
      depositedAmount: 100,
      response: { totalDeductionsAmount: 20 },
    } as never);
    await expect(
      over.deductionHandler.execute(new RegisterManualDeductionCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 4, 'LLANTA', 80.01, 'Llanta rota')),
    ).rejects.toMatchObject({ code: 'INVALID_MANUAL_DEDUCTION' });
  });
});

describe('CompleteDepositReviewHandler - ramas adicionales', () => {
  it('respuestas duplicadas -> DEPOSIT_REVIEW_INCOMPLETE', async () => {
    const { completeHandler } = build('PLATFORM_ADMIN');
    const dup = new CompleteDepositReviewCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 4, [...answers, answers[0]]);
    await expect(completeHandler.execute(dup)).rejects.toMatchObject({ code: 'DEPOSIT_REVIEW_INCOMPLETE' });
  });

  it('un punto automático sin cumplir se nombra en lenguaje de negocio en el error', async () => {
    const { completeHandler, review } = build('PLATFORM_ADMIN');
    review.compute.mockResolvedValue({
      ret: buildReturnRecord({ status: 'SIN_DANOS' }),
      automatic: { ...passing, receiptsValidated: false, noOpenIncidents: false },
      deductions: [],
      depositRequired: true,
      response: {},
    } as never);

    const error = await completeHandler.execute(completeCmd()).catch((e: unknown) => e);

    expect((error as { code: string }).code).toBe('DEPOSIT_REVIEW_AUTOMATIC_CHECKS_FAILED');
    expect((error as Error).message).toContain('comprobantes validados');
    expect((error as Error).message).toContain('sin incidencias abiertas');
  });

  it('revisión ya existente: se vuelve a registrar (upsert) con quién y cuándo, y vincula las deducciones pendientes', async () => {
    const { completeHandler, upsert } = build('PLATFORM_ADMIN');
    await completeHandler.execute(completeCmd());
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { returnId: 'ret-1' },
        update: expect.objectContaining({ reviewed: true, reviewedBy: 'uid-1', reviewedAt: FIXED_NOW, version: { increment: 1 } }),
      }),
    );
  });
});
