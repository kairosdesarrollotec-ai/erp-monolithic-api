import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { ExpenseRepositoryPort } from '../ports/expense-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { UpdateExpenseCommand } from './update-expense.command';
import { ExpenseRecord } from '../../domain/expense.types';

@Injectable()
export class UpdateExpenseHandler {
  constructor(
    private readonly expenseRepository: ExpenseRepositoryPort,
    private readonly accessService: ExpenseAccessService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly prisma: PrismaService,
  ) {}

  async execute(command: UpdateExpenseCommand): Promise<ExpenseRecord> {
    const ctx = await this.accessService.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      action: 'CREATE',
    });

    const actorDisplayName = await this.resolveActorName(
      command.firebaseUid,
      ctx.companyId,
      command.actorName,
      command.actorEmail,
    );

    return this.prisma.$transaction(async (tx) => {
      const updated = await this.expenseRepository.updateMinorData(
        command.id,
        { operatingCompanyId: ctx.companyId },
        {
          ...(command.description !== undefined ? { description: command.description.trim() } : {}),
          ...(command.provider !== undefined ? { provider: command.provider?.trim() || null } : {}),
          ...(command.paymentMethod !== undefined ? { paymentMethod: command.paymentMethod } : {}),
          ...(command.operationNumber !== undefined
            ? { paymentOperationNumber: command.operationNumber?.trim() || null }
            : {}),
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
          entityId: updated.id,
          action: 'EXPENSE_UPDATED',
          changes: {
            description: command.description,
            provider: command.provider,
            paymentMethod: command.paymentMethod,
            operationNumber: command.operationNumber,
            updatedByName: actorDisplayName,
            newVersion: updated.version,
          },
        },
        tx,
      );

      return updated;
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
