import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ExpenseCategoryRepositoryPort } from '../ports/expense-category-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { UpdateExpenseCategoryCommand } from './update-expense-category.command';
import { ExpenseCategoryRecord } from '../../domain/expense.types';
import { ExpenseCategoryNotFoundError } from '../../domain/expense-errors';

@Injectable()
export class UpdateExpenseCategoryHandler {
  constructor(
    private readonly categoryRepository: ExpenseCategoryRepositoryPort,
    private readonly accessService: ExpenseAccessService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly prisma: PrismaService,
  ) {}

  async execute(command: UpdateExpenseCategoryCommand): Promise<ExpenseCategoryRecord> {
    const initial = command.companyId
      ? await this.categoryRepository.findById(command.id, {
          operatingCompanyId: command.companyId,
        })
      : await this.categoryRepository.findById(command.id);
    if (!initial) {
      throw new ExpenseCategoryNotFoundError(command.id);
    }
    const companyId = command.companyId ?? initial.operatingCompanyId;
    if (!companyId) {
      throw new ExpenseCategoryNotFoundError(command.id);
    }

    const ctx = await this.accessService.authorize({
      firebaseUid: command.firebaseUid,
      companyId,
      action: 'MANAGE_CATEGORIES',
    });

    return this.prisma.$transaction(async (tx) => {
      const updated = await this.categoryRepository.update(
        command.id,
        { operatingCompanyId: ctx.companyId },
        {
          ...(command.name !== undefined ? { name: command.name.trim() } : {}),
          ...(command.requiresVehicle !== undefined
            ? { requiresVehicle: command.requiresVehicle }
            : {}),
          ...(command.active !== undefined ? { active: command.active } : {}),
          updatedBy: command.firebaseUid,
        },
        tx,
      );

      await this.auditRepository.recordExpenseEvent(
        {
          organizationId: ctx.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'expense_category',
          entityId: updated.id,
          action: 'EXPENSE_CATEGORY_UPDATED',
          changes: {
            name: command.name,
            requiresVehicle: command.requiresVehicle,
            active: command.active,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'ExpenseCategory',
          aggregateId: updated.id,
          eventType: 'ExpenseCategoryChanged',
          payload: {
            categoryId: updated.id,
            companyId: ctx.companyId,
            action: 'UPDATED',
            active: updated.active,
          },
        },
        tx,
      );

      return updated;
    });
  }
}
