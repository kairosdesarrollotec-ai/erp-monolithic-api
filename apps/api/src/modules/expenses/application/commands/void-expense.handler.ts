import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ExpenseRepositoryPort } from '../ports/expense-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { VoidExpenseCommand } from './void-expense.command';
import { ExpenseRecord } from '../../domain/expense.types';
import { assertCanVoidExpense } from '../../domain/expense.rules';
import { ExpenseNotFoundError } from '../../domain/expense-errors';

@Injectable()
export class VoidExpenseHandler {
  constructor(
    private readonly expenseRepository: ExpenseRepositoryPort,
    private readonly accessService: ExpenseAccessService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly clock: ClockPort,
    private readonly prisma: PrismaService,
  ) {}

  async execute(command: VoidExpenseCommand): Promise<ExpenseRecord> {
    const ctx = await this.accessService.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      action: 'VOID',
    });

    const existing = await this.expenseRepository.findById(command.id, {
      operatingCompanyId: ctx.companyId,
    });
    if (!existing) {
      throw new ExpenseNotFoundError(command.id);
    }

    assertCanVoidExpense(existing.status, command.reason);

    const voidedAt = this.clock.now();
    const actorDisplayName = await this.resolveActorName(
      command.firebaseUid,
      ctx.companyId,
      command.actorName,
      command.actorEmail,
    );

    return this.prisma.$transaction(async (tx) => {
      const voided = await this.expenseRepository.voidExpense(
        command.id,
        { operatingCompanyId: ctx.companyId },
        {
          voidReason: command.reason.trim(),
          voidedBy: command.firebaseUid,
          voidedByName: actorDisplayName,
          voidedAt,
          updatedBy: command.firebaseUid,
          updatedByName: actorDisplayName,
        },
        command.ifMatchVersion,
        tx,
      );

      await this.auditRepository.recordExpenseEvent(
        {
          organizationId: ctx.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'expense',
          entityId: voided.id,
          action: 'EXPENSE_VOIDED',
          changes: {
            reason: command.reason.trim(),
            voidedBy: command.firebaseUid,
            voidedByName: actorDisplayName,
            voidedAt: voidedAt.toISOString(),
            newVersion: voided.version,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'Expense',
          aggregateId: voided.id,
          eventType: 'ExpenseVoided',
          payload: {
            expenseId: voided.id,
            companyId: ctx.companyId,
            branchId: voided.branchId,
            reason: command.reason.trim(),
            voidedBy: command.firebaseUid,
            voidedAt: voidedAt.toISOString(),
          },
        },
        tx,
      );

      return voided;
    });
  }

  private async resolveActorName(
    firebaseUid: string,
    operatingCompanyId: string,
    actorName?: string | null,
    actorEmail?: string | null,
  ): Promise<string | null> {
    let employee: { fullName: string; email: string | null } | null = null;
    try {
      if (this.prisma?.employee?.findFirst) {
        employee = await this.prisma.employee.findFirst({
          where: {
            firebaseUid,
            operatingCompanyId,
          },
          select: { fullName: true, email: true },
        });
      }
    } catch {
      // Ignorar error si no está disponible la tabla
    }

    const name = actorName?.trim() || employee?.fullName?.trim();
    if (name) return name;
    const email = actorEmail?.trim() || employee?.email?.trim();
    return email || null;
  }
}
