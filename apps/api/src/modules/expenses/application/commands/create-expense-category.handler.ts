import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ExpenseCategoryRepositoryPort } from '../ports/expense-category-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { CreateExpenseCategoryCommand } from './create-expense-category.command';
import { ExpenseCategoryRecord } from '../../domain/expense.types';
import { ExpenseCategoryCodeAlreadyExistsError } from '../../domain/expense-errors';

@Injectable()
export class CreateExpenseCategoryHandler {
  constructor(
    private readonly categoryRepository: ExpenseCategoryRepositoryPort,
    private readonly accessService: ExpenseAccessService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly prisma: PrismaService,
  ) {}

  async execute(command: CreateExpenseCategoryCommand): Promise<ExpenseCategoryRecord> {
    const ctx = await this.accessService.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      action: 'MANAGE_CATEGORIES',
    });

    const normalizedCode = command.code.trim().toUpperCase();

    const existing = await this.categoryRepository.findByCode(
      normalizedCode,
      ctx.companyId,
    );
    if (existing) {
      throw new ExpenseCategoryCodeAlreadyExistsError(normalizedCode);
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await this.categoryRepository.create(
        {
          organizationId: ctx.organizationId,
          operatingCompanyId: ctx.companyId,
          code: normalizedCode,
          name: command.name.trim(),
          group: command.group,
          requiresVehicle: command.requiresVehicle,
          active: true,
          createdBy: command.firebaseUid,
          updatedBy: command.firebaseUid,
        },
        tx,
      );

      await this.auditRepository.recordExpenseEvent(
        {
          organizationId: ctx.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'expense_category',
          entityId: created.id,
          action: 'EXPENSE_CATEGORY_CREATED',
          changes: {
            code: created.code,
            name: created.name,
            group: created.group,
            requiresVehicle: created.requiresVehicle,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'ExpenseCategory',
          aggregateId: created.id,
          eventType: 'ExpenseCategoryChanged',
          payload: {
            categoryId: created.id,
            companyId: ctx.companyId,
            code: created.code,
            name: created.name,
            action: 'CREATED',
          },
        },
        tx,
      );

      return created;
    });
  }
}
