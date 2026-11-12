import { BadRequestException } from '@nestjs/common';
import { firstValueFrom, from } from 'rxjs';
import { ReturnsController } from './returns.controller';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import type {
  ClaimIdempotencyKeyInput,
  CompleteIdempotencyKeyInput,
  IdempotencyClaimResult,
  IdempotencyRecord,
} from '../../../../common/application/ports/idempotency.port';
import { IdempotencyPort } from '../../../../common/application/ports/idempotency.port';
import { IfMatchRequiredError } from '../../../reservations/domain/reservation-errors';
import { RegisterManualDeductionCommand } from '../../application/commands/register-manual-deduction.command';
import { CompleteDepositReviewCommand } from '../../application/commands/complete-deposit-review.command';
import { GetDepositReviewQuery } from '../../application/queries/get-deposit-review.query';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const BRANCH = '22222222-2222-4222-8222-222222222222';
const RETURN_ID = '33333333-3333-4333-8333-333333333333';
const req = { firebaseUid: 'uid-1' } as never;

const deductionItem = { id: 'ded-1', returnId: RETURN_ID, type: 'LIMPIEZA', amount: 80, reason: 'Interior sucio', registeredAt: 'x', registeredBy: 'uid-1' };

/** Puerto de idempotencia en memoria: misma semántica que la tabla UNIQUE (CLAIMED / REPLAY / MISMATCH). */
class InMemoryIdempotencyPort extends IdempotencyPort {
  private readonly records = new Map<string, { requestHash: string; record: IdempotencyRecord | null }>();

  async claim(input: ClaimIdempotencyKeyInput): Promise<IdempotencyClaimResult> {
    const existing = this.records.get(input.key);
    if (!existing) {
      this.records.set(input.key, { requestHash: input.requestHash, record: null });
      return { status: 'CLAIMED' };
    }
    if (existing.requestHash !== input.requestHash) return { status: 'MISMATCH' };
    if (!existing.record) return { status: 'IN_PROGRESS' };
    return { status: 'REPLAY', record: existing.record };
  }

  async complete(input: CompleteIdempotencyKeyInput): Promise<void> {
    const existing = this.records.get(input.key);
    if (existing) {
      existing.record = { requestHash: existing.requestHash, statusCode: input.statusCode, responseBody: input.responseBody };
    }
  }

  async release(key: string): Promise<void> {
    this.records.delete(key);
  }
}

describe('ReturnsController - revisión previa de garantía (REQ-VR-13)', () => {
  let getHandler: { execute: jest.Mock };
  let completeHandler: { execute: jest.Mock };
  let deductionHandler: { execute: jest.Mock };
  let controller: ReturnsController;

  beforeEach(() => {
    getHandler = { execute: jest.fn().mockResolvedValue({ returnId: RETURN_ID, canRelease: false }) };
    completeHandler = { execute: jest.fn().mockResolvedValue({ returnId: RETURN_ID, reviewed: true, canRelease: true }) };
    deductionHandler = { execute: jest.fn().mockResolvedValue(deductionItem) };
    const unused = Array.from({ length: 23 }, () => undefined);
    controller = new (ReturnsController as unknown as new (...args: unknown[]) => ReturnsController)(
      ...unused,
      getHandler,
      completeHandler,
      deductionHandler,
    );
  });

  describe('GET /returns/:id/deposit-review', () => {
    it('arma la consulta con el usuario autenticado y el contexto empresa/sede', async () => {
      const result = await controller.depositReview(req, RETURN_ID, { companyId: COMPANY, branchId: BRANCH } as never);

      expect(result).toMatchObject({ returnId: RETURN_ID });
      const query = getHandler.execute.mock.calls[0][0] as GetDepositReviewQuery;
      expect(query).toMatchObject({ id: RETURN_ID, firebaseUid: 'uid-1', companyId: COMPANY, branchId: BRANCH });
    });
  });

  describe('POST complete-deposit-review', () => {
    const dto = {
      companyId: COMPANY,
      branchId: BRANCH,
      manualAnswers: [
        { checkKey: 'FUEL', applies: false },
        { checkKey: 'CLEANING', applies: true, amount: 60, reason: 'Sucio' },
      ],
      notes: 'ok',
    } as never;

    it('428 si falta If-Match y no ejecuta el comando', async () => {
      await expect(controller.completeDepositReviewCommand(req, RETURN_ID, dto, undefined as never)).rejects.toBeInstanceOf(IfMatchRequiredError);
      expect(completeHandler.execute).not.toHaveBeenCalled();
    });

    it('400 si If-Match no es un ETag fuerte con versión entera', async () => {
      await expect(controller.completeDepositReviewCommand(req, RETURN_ID, dto, 'W/"3"')).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.completeDepositReviewCommand(req, RETURN_ID, dto, '3')).rejects.toBeInstanceOf(BadRequestException);
      expect(completeHandler.execute).not.toHaveBeenCalled();
    });

    it('pasa la versión de If-Match y normaliza monto/motivo ausentes a null', async () => {
      await controller.completeDepositReviewCommand(req, RETURN_ID, dto, '"5"');

      const command = completeHandler.execute.mock.calls[0][0] as CompleteDepositReviewCommand;
      expect(command).toMatchObject({ id: RETURN_ID, firebaseUid: 'uid-1', companyId: COMPANY, branchId: BRANCH, expectedVersion: 5, notes: 'ok' });
      expect(command.manualAnswers).toEqual([
        { checkKey: 'FUEL', applies: false, amount: null, reason: null },
        { checkKey: 'CLEANING', applies: true, amount: 60, reason: 'Sucio' },
      ]);
    });

    it('un 412 del handler (versión desfasada) llega tal cual al cliente', async () => {
      const stale = Object.assign(new Error('versión'), { code: 'RETURN_VERSION_CONFLICT' });
      completeHandler.execute.mockRejectedValueOnce(stale);
      await expect(controller.completeDepositReviewCommand(req, RETURN_ID, dto, '"1"')).rejects.toBe(stale);
    });
  });

  describe('POST register-manual-deduction', () => {
    const dto = { companyId: COMPANY, branchId: BRANCH, type: 'LIMPIEZA', amount: 80, reason: 'Interior sucio' } as never;

    it('428 si falta If-Match y no ejecuta el comando', async () => {
      await expect(controller.registerManualDeductionCommand(req, RETURN_ID, dto, undefined as never)).rejects.toBeInstanceOf(IfMatchRequiredError);
      expect(deductionHandler.execute).not.toHaveBeenCalled();
    });

    it('pasa la versión, el tipo, el monto y el motivo al comando', async () => {
      const result = await controller.registerManualDeductionCommand(req, RETURN_ID, dto, '"3"');

      expect(result).toEqual(deductionItem);
      const command = deductionHandler.execute.mock.calls[0][0] as RegisterManualDeductionCommand;
      expect(command).toMatchObject({
        id: RETURN_ID,
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        expectedVersion: 3,
        type: 'LIMPIEZA',
        amount: 80,
        reason: 'Interior sucio',
      });
    });

    it('un 412 del handler (versión desfasada) llega tal cual al cliente', async () => {
      const stale = Object.assign(new Error('versión'), { code: 'RETURN_VERSION_CONFLICT' });
      deductionHandler.execute.mockRejectedValueOnce(stale);
      await expect(controller.registerManualDeductionCommand(req, RETURN_ID, dto, '"1"')).rejects.toBe(stale);
    });
  });

  describe('idempotencia (IdempotencyInterceptor sobre los comandos nuevos)', () => {
    function httpContext(key: string, body: unknown, url: string) {
      const request = {
        headers: { 'idempotency-key': key },
        firebaseUid: 'uid-1',
        method: 'POST',
        originalUrl: url,
        body,
      };
      return { switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ statusCode: 201 }) }) } as never;
    }

    it('misma Idempotency-Key y mismo contenido: el descuento se registra UNA sola vez y el reintento recibe la respuesta guardada', async () => {
      const interceptor = new IdempotencyInterceptor(new InMemoryIdempotencyPort());
      const body = { companyId: COMPANY, branchId: BRANCH, type: 'LIMPIEZA', amount: 80, reason: 'Interior sucio' };
      const url = `/returns/${RETURN_ID}/commands/register-manual-deduction`;
      const run = () =>
        interceptor.intercept(httpContext('key-ded-1', body, url), {
          handle: () => from(controller.registerManualDeductionCommand(req, RETURN_ID, body as never, '"3"')),
        });

      const first = await firstValueFrom(await run());
      const replay = await firstValueFrom(await run());

      expect(first).toEqual(deductionItem);
      expect(replay).toEqual(deductionItem);
      expect(deductionHandler.execute).toHaveBeenCalledTimes(1);
    });

    it('misma clave con monto distinto: 409 IDEMPOTENCY_KEY_REUSED y no se registra otro descuento', async () => {
      const interceptor = new IdempotencyInterceptor(new InMemoryIdempotencyPort());
      const url = `/returns/${RETURN_ID}/commands/register-manual-deduction`;
      const bodyA = { companyId: COMPANY, branchId: BRANCH, type: 'LIMPIEZA', amount: 80, reason: 'Interior sucio' };
      const bodyB = { ...bodyA, amount: 120 };
      const exec = (body: typeof bodyA) =>
        interceptor.intercept(httpContext('key-ded-2', body, url), {
          handle: () => from(controller.registerManualDeductionCommand(req, RETURN_ID, body as never, '"3"')),
        });

      await firstValueFrom(await exec(bodyA));
      await expect(exec(bodyB)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_REUSED' }) });
      expect(deductionHandler.execute).toHaveBeenCalledTimes(1);
    });

    it('complete-deposit-review: el reintento con la misma clave no vuelve a completar la revisión', async () => {
      const interceptor = new IdempotencyInterceptor(new InMemoryIdempotencyPort());
      const body = { companyId: COMPANY, branchId: BRANCH, manualAnswers: [{ checkKey: 'FUEL', applies: false }] };
      const url = `/returns/${RETURN_ID}/commands/complete-deposit-review`;
      const run = () =>
        interceptor.intercept(httpContext('key-rev-1', body, url), {
          handle: () => from(controller.completeDepositReviewCommand(req, RETURN_ID, body as never, '"5"')),
        });

      await firstValueFrom(await run());
      await firstValueFrom(await run());

      expect(completeHandler.execute).toHaveBeenCalledTimes(1);
    });

    it('los dos comandos nuevos declaran IdempotencyInterceptor en el controller', () => {
      const interceptorsOf = (name: 'completeDepositReviewCommand' | 'registerManualDeductionCommand') =>
        (Reflect.getMetadata('__interceptors__', ReturnsController.prototype[name]) ?? []) as unknown[];
      expect(interceptorsOf('completeDepositReviewCommand')).toContain(IdempotencyInterceptor);
      expect(interceptorsOf('registerManualDeductionCommand')).toContain(IdempotencyInterceptor);
    });
  });
});
