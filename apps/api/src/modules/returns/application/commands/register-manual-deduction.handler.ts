import { Injectable } from '@nestjs/common';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import { DepositReviewService } from '../services/deposit-review.service';
import { InvalidManualDeductionError, ReturnNoDepositToSettleError, ReturnStateConflictError } from '../../domain/return-errors';
import { roundMoney } from '../../domain/return-rules';
import type { ManualDeductionType } from '../../domain/deposit-review';
import type { DepositManualDeductionItemResponse } from '../../presentation/http/dto/deposit-review.response';
import { RegisterManualDeductionCommand } from './register-manual-deduction.command';

/**
 * POST /returns/{id}/commands/register-manual-deduction - descuento manual sobre la garantía (BR-DEV-GAR-006):
 * limpieza, llanta u otros, con monto > 0 y motivo (mín. 3 caracteres). No puede exceder la garantía depositada
 * restante (BR-DEV-GAR-002). Queda auditado y se descuenta en close-financial. Permiso RETURN.CLOSE_FINANCIAL.
 */
@Injectable()
export class RegisterManualDeductionHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    private readonly review: DepositReviewService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
  ) {}

  async execute(command: RegisterManualDeductionCommand): Promise<DepositManualDeductionItemResponse> {
    const { context, scope } = await this.access.authorize(command, 'CLOSE_FINANCIAL');

    const amount = roundMoney(command.amount);
    const reason = command.reason.trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new InvalidManualDeductionError('El monto de la deducción debe ser mayor que cero.');
    }
    if (reason.length < 3) {
      throw new InvalidManualDeductionError('El motivo de la deducción es obligatorio (mínimo 3 caracteres).');
    }

    return this.transactionManager.run(async (tx) => {
      const now = this.clock.now();
      const current = await this.review.compute({ returnId: command.id, scope, now, tx });
      if (current.ret.status !== 'SIN_DANOS' && current.ret.status !== 'CON_DANOS') {
        throw new ReturnStateConflictError('registrar descuentos de garantía en', current.ret.status);
      }
      if (!current.depositRequired) {
        throw new ReturnNoDepositToSettleError();
      }
      const remaining = roundMoney(current.depositedAmount - current.response.totalDeductionsAmount);
      if (amount > remaining) {
        throw new InvalidManualDeductionError(
          `El descuento (${amount.toFixed(2)}) excede la garantía depositada restante (${Math.max(remaining, 0).toFixed(2)}).`,
        );
      }

      await this.returns.update(
        { id: command.id, scope, expectedVersion: command.expectedVersion, updatedBy: command.firebaseUid },
        tx,
      );
      const existingReview = await tx.depositReview.findUnique({ where: { returnId: command.id }, select: { id: true } });
      const created = await tx.depositManualDeduction.create({
        data: {
          organizationId: context.organizationId,
          operatingCompanyId: context.companyId,
          returnId: command.id,
          reviewId: existingReview?.id ?? null,
          type: command.type,
          amount,
          reason,
          registeredBy: command.firebaseUid,
        },
      });

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: current.ret.rentalId,
          action: 'RETURN_MANUAL_DEDUCTION_REGISTERED',
          changes: { returnId: command.id, deductionId: created.id, type: command.type, amount, reason },
        },
        tx,
      );
      await this.outboxRepository.publish(
        {
          aggregateType: 'return',
          aggregateId: command.id,
          eventType: 'ManualDepositDeductionRegistered.v1',
          payload: {
            returnId: command.id,
            rentalId: current.ret.rentalId,
            deductionId: created.id,
            type: command.type,
            amount,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
          },
        },
        tx,
      );

      return {
        id: created.id,
        returnId: created.returnId,
        type: created.type as ManualDeductionType,
        amount: roundMoney(Number(created.amount)),
        reason: created.reason,
        registeredAt: created.registeredAt.toISOString(),
        registeredBy: created.registeredBy,
      };
    });
  }
}
