import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ExpenseRepositoryPort } from '../ports/expense-repository.port';
import { ExpenseCategoryRepositoryPort } from '../ports/expense-category-repository.port';
import { ExpenseVoucherStoragePort } from '../ports/expense-voucher-storage.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { CreateExpenseCommand } from './create-expense.command';
import {
  EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES,
  ExpenseRecord,
  MAX_EXPENSE_VOUCHER_BYTES,
} from '../../domain/expense.types';
import {
  assertCategoryActive,
  assertExpenseDateNotFuture,
  assertExpenseVehicleIfRequired,
  assertExpenseVoucherProvided,
  assertValidExpenseAmount,
} from '../../domain/expense.rules';
import {
  ExpenseCategoryNotFoundError,
  ExpenseVehicleNotFoundError,
  ExpenseVoucherNotFoundError,
  InvalidExpenseVoucherError,
} from '../../domain/expense-errors';

@Injectable()
export class CreateExpenseHandler {
  constructor(
    private readonly expenseRepository: ExpenseRepositoryPort,
    private readonly categoryRepository: ExpenseCategoryRepositoryPort,
    private readonly voucherStorage: ExpenseVoucherStoragePort,
    private readonly accessService: ExpenseAccessService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly clock: ClockPort,
    private readonly prisma: PrismaService,
  ) {}

  async execute(command: CreateExpenseCommand): Promise<ExpenseRecord> {
    const ctx = await this.accessService.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
      action: 'CREATE',
    });

    assertValidExpenseAmount(command.amount);
    assertExpenseDateNotFuture(command.expenseDate, this.clock.now());
    assertExpenseVoucherProvided(command.voucherDocumentId);

    const voucherMeta = await this.voucherStorage.getMetadata({
      companyId: ctx.companyId,
      voucherDocumentId: command.voucherDocumentId,
    });
    if (!voucherMeta) {
      throw new ExpenseVoucherNotFoundError();
    }

    if (voucherMeta.sizeBytes > MAX_EXPENSE_VOUCHER_BYTES) {
      throw new InvalidExpenseVoucherError(
        `El archivo del comprobante supera el tamaño máximo permitido de 12 MB (tamaño: ${voucherMeta.sizeBytes} bytes).`,
      );
    }
    if (voucherMeta.sizeBytes <= 0) {
      throw new InvalidExpenseVoucherError('El tamaño del comprobante debe ser mayor que cero.');
    }

    if (
      !(EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES as readonly string[]).includes(
        voucherMeta.contentType,
      )
    ) {
      throw new InvalidExpenseVoucherError(
        `El tipo de comprobante «${voucherMeta.contentType}» no está permitido. Solo se admite image/jpeg, image/png o application/pdf.`,
      );
    }

    const category = await this.categoryRepository.findById(command.categoryId, {
      operatingCompanyId: ctx.companyId,
    });
    if (!category) {
      throw new ExpenseCategoryNotFoundError(command.categoryId);
    }
    assertCategoryActive(category);
    assertExpenseVehicleIfRequired(category, command.vehicleId);

    if (command.vehicleId) {
      const vehicle = await this.prisma.vehicle.findFirst({
        where: {
          id: command.vehicleId,
          operatingCompanyId: ctx.companyId,
        },
      });
      if (!vehicle) {
        throw new ExpenseVehicleNotFoundError(command.vehicleId);
      }
    }

    const expenseDate = new Date(`${command.expenseDate}T00:00:00.000Z`);
    const actorDisplayName = await this.resolveActorName(
      command.firebaseUid,
      ctx.companyId,
      command.actorName,
      command.actorEmail,
    );

    return this.prisma.$transaction(async (tx) => {
      const created = await this.expenseRepository.create(
        {
          organizationId: ctx.organizationId,
          operatingCompanyId: ctx.companyId,
          branchId: ctx.branchId,
          categoryId: command.categoryId,
          expenseDate,
          amount: command.amount,
          currency: command.currency || 'PEN',
          provider: command.provider?.trim() || null,
          description: command.description.trim(),
          vehicleId: command.vehicleId ?? null,
          voucherDocumentId: command.voucherDocumentId,
          voucherFileType: voucherMeta.contentType,
          paymentMethod: command.paymentMethod ?? null,
          paymentOperationNumber: command.operationNumber?.trim() || null,
          createdBy: command.firebaseUid,
          createdByName: actorDisplayName,
          updatedBy: command.firebaseUid,
          updatedByName: actorDisplayName,
        },
        tx,
      );

      await this.auditRepository.recordExpenseEvent(
        {
          organizationId: ctx.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'expense',
          entityId: created.id,
          action: 'EXPENSE_REGISTERED',
          changes: {
            companyId: ctx.companyId,
            branchId: ctx.branchId,
            categoryId: command.categoryId,
            amount: command.amount,
            expenseDate: command.expenseDate,
            vehicleId: command.vehicleId ?? null,
            voucherDocumentId: command.voucherDocumentId,
            createdByName: actorDisplayName,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'Expense',
          aggregateId: created.id,
          eventType: 'ExpenseRegistered',
          payload: {
            expenseId: created.id,
            companyId: ctx.companyId,
            branchId: ctx.branchId,
            categoryId: command.categoryId,
            amount: command.amount,
            currency: command.currency || 'PEN',
            expenseDate: command.expenseDate,
            vehicleId: command.vehicleId ?? null,
            status: created.status,
          },
        },
        tx,
      );

      return created;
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
      // Si la consulta falla o no está disponible
    }

    const name = actorName?.trim() || employee?.fullName?.trim();
    if (name) return name;
    const email = actorEmail?.trim() || employee?.email?.trim();
    return email || null;
  }
}
