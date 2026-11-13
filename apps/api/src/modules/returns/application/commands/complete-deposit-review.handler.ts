import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import { DepositReviewService } from '../services/deposit-review.service';
import {
  DepositReviewAutomaticChecksFailedError,
  DepositReviewIncompleteError,
  ManualDeductionRequiredError,
  ReturnNoDepositToSettleError,
  ReturnStateConflictError,
} from '../../domain/return-errors';
import {
  allAutomaticChecksPassed,
  checksMissingDeduction,
  hasDuplicateAnswers,
  missingManualAnswers,
} from '../../domain/deposit-review';
import type { DepositReviewResponse } from '../../presentation/http/dto/deposit-review.response';
import { CompleteDepositReviewCommand } from './complete-deposit-review.command';

const AUTOMATIC_CHECK_LABELS: Record<string, string> = {
  receptionComplete: 'recepción completa',
  receiptsValidated: 'comprobantes validados',
  evidenceComplete: 'evidencia completa',
  noOpenIncidents: 'sin incidencias abiertas',
  damagesResolved: 'daños resueltos',
};

/**
 * POST /returns/{id}/commands/complete-deposit-review - registro formal de la revisión previa de garantía
 * (BR-DEV-GAR-004 / 005). Permiso RETURN.REVIEW_DEPOSIT_RELEASE. Los puntos automáticos se recalculan en el servidor;
 * del cliente solo llegan las respuestas manuales. Una misma persona puede revisar y liberar si tiene ambos permisos.
 */
@Injectable()
export class CompleteDepositReviewHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    private readonly review: DepositReviewService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
  ) {}

  async execute(command: CompleteDepositReviewCommand): Promise<DepositReviewResponse> {
    const { context, scope } = await this.access.authorize(command, 'REVIEW_DEPOSIT_RELEASE');

    return this.transactionManager.run(async (tx) => {
      const now = this.clock.now();
      const before = await this.review.compute({ returnId: command.id, scope, now, tx });
      if (before.ret.status !== 'SIN_DANOS' && before.ret.status !== 'CON_DANOS') {
        throw new ReturnStateConflictError('revisar la garantía de', before.ret.status);
      }
      // DEC-ALQ-COMPANY-DRIVER-004 / SC-DEV-GAR-002.04: sin garantía no hay revisión que registrar.
      if (!before.depositRequired) {
        throw new ReturnNoDepositToSettleError();
      }

      const missing = missingManualAnswers(command.manualAnswers);
      if (missing.length > 0 || hasDuplicateAnswers(command.manualAnswers)) {
        throw new DepositReviewIncompleteError(missing.length > 0 ? missing : ['respuestas duplicadas']);
      }
      if (!allAutomaticChecksPassed(before.automatic)) {
        const failed = Object.entries(before.automatic)
          .filter(([, ok]) => !ok)
          .map(([key]) => AUTOMATIC_CHECK_LABELS[key] ?? key);
        throw new DepositReviewAutomaticChecksFailedError(failed);
      }
      const needDeduction = checksMissingDeduction(
        command.manualAnswers,
        before.deductions.map((d) => d.type),
      );
      if (needDeduction.length > 0) {
        throw new ManualDeductionRequiredError(needDeduction);
      }

      // Control de concurrencia (If-Match): sube la versión de la devolución; 412 si cambió.
      await this.returns.update(
        { id: command.id, scope, expectedVersion: command.expectedVersion, updatedBy: command.firebaseUid },
        tx,
      );

      const manualAnswers = command.manualAnswers.map((a) => ({
        checkKey: a.checkKey,
        applies: a.applies,
        amount: a.amount ?? null,
        reason: a.reason ?? null,
      })) as unknown as Prisma.InputJsonValue;
      const snapshot = {
        receptionComplete: before.automatic.receptionComplete,
        receiptsValidated: before.automatic.receiptsValidated,
        evidenceComplete: before.automatic.evidenceComplete,
        noOpenIncidents: before.automatic.noOpenIncidents,
        damagesResolved: before.automatic.damagesResolved,
        manualAnswers,
        reviewed: true,
        reviewedAt: now,
        reviewedBy: command.firebaseUid,
        reviewerName: context.roleName,
        canRelease: true,
        notes: command.notes ?? null,
      };
      const persisted = await tx.depositReview.upsert({
        where: { returnId: command.id },
        create: {
          organizationId: context.organizationId,
          operatingCompanyId: context.companyId,
          branchId: context.branchId,
          returnId: command.id,
          ...snapshot,
          createdBy: command.firebaseUid,
          updatedBy: command.firebaseUid,
        },
        update: { ...snapshot, updatedBy: command.firebaseUid, version: { increment: 1 } },
      });
      // Vincula las deducciones ya registradas a esta revisión (quedan referenciadas en la foto de auditoría).
      await tx.depositManualDeduction.updateMany({
        where: { returnId: command.id, operatingCompanyId: context.companyId, reviewId: null },
        data: { reviewId: persisted.id },
      });

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: before.ret.rentalId,
          action: 'RETURN_DEPOSIT_REVIEW_COMPLETED',
          changes: {
            returnId: command.id,
            reviewId: persisted.id,
            automaticChecks: before.automatic,
            manualAnswers: command.manualAnswers,
            deductionsCount: before.deductions.length,
          },
        },
        tx,
      );
      await this.outboxRepository.publish(
        {
          aggregateType: 'return',
          aggregateId: command.id,
          eventType: 'DepositReviewCompleted.v1',
          payload: {
            returnId: command.id,
            rentalId: before.ret.rentalId,
            reviewId: persisted.id,
            reviewedBy: command.firebaseUid,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
          },
        },
        tx,
      );

      const after = await this.review.compute({ returnId: command.id, scope, now, tx });
      return after.response;
    });
  }
}
