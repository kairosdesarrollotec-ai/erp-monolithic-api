import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  CreateExpenseData,
  ExpenseListResult,
  ExpenseRepositoryPort,
  UpdateExpenseMinorData,
  VoidExpenseData,
} from '../../application/ports/expense-repository.port';
import {
  ExpenseAlreadyVoidedError,
  ExpenseNotFoundError,
  ExpenseVersionConflictError,
} from '../../domain/expense-errors';
import { ExpenseListFilter, ExpenseRecord } from '../../domain/expense.types';
import { toExpenseRecord } from './expense-persistence.mapper';

@Injectable()
export class PrismaExpenseRepository implements ExpenseRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateExpenseData, tx?: Prisma.TransactionClient): Promise<ExpenseRecord> {
    const client = tx ?? this.prisma;
    const created = await client.expense.create({
      data: {
        organizationId: data.organizationId,
        operatingCompanyId: data.operatingCompanyId,
        branchId: data.branchId,
        categoryId: data.categoryId,
        expenseDate: data.expenseDate,
        amount: new Prisma.Decimal(data.amount),
        currency: data.currency,
        provider: data.provider ?? null,
        description: data.description,
        vehicleId: data.vehicleId ?? null,
        voucherDocumentId: data.voucherDocumentId,
        voucherFileType: data.voucherFileType ?? null,
        paymentMethod: data.paymentMethod ?? null,
        paymentOperationNumber: data.paymentOperationNumber ?? null,
        status: data.status ?? 'ACTIVE',
        createdBy: data.createdBy,
        createdByName: data.createdByName ?? null,
        updatedBy: data.updatedBy,
        updatedByName: data.updatedByName ?? null,
      },
      include: {
        category: true,
        vehicle: true,
      },
    });
    return toExpenseRecord(created);
  }

  async findById(
    id: string,
    scope?: { operatingCompanyId?: string },
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseRecord | null> {
    const client = tx ?? this.prisma;
    const found = await client.expense.findFirst({
      where: {
        id,
        ...(scope?.operatingCompanyId ? { operatingCompanyId: scope.operatingCompanyId } : {}),
      },
      include: {
        category: true,
        vehicle: true,
      },
    });
    return found ? toExpenseRecord(found) : null;
  }

  async updateMinorData(
    id: string,
    scope: { operatingCompanyId: string },
    data: UpdateExpenseMinorData,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseRecord> {
    const client = tx ?? this.prisma;
    const result = await client.expense.updateMany({
      where: {
        id,
        operatingCompanyId: scope.operatingCompanyId,
        version: expectedVersion,
      },
      data: {
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.provider !== undefined ? { provider: data.provider } : {}),
        ...(data.paymentMethod !== undefined ? { paymentMethod: data.paymentMethod } : {}),
        ...(data.paymentOperationNumber !== undefined
          ? { paymentOperationNumber: data.paymentOperationNumber }
          : {}),
        updatedBy: data.updatedBy,
        ...(data.updatedByName !== undefined ? { updatedByName: data.updatedByName } : {}),
        version: { increment: 1 },
      },
    });

    if (result.count === 0) {
      const existing = await client.expense.findFirst({
        where: { id, operatingCompanyId: scope.operatingCompanyId },
      });
      if (!existing) {
        throw new ExpenseNotFoundError(id);
      }
      throw new ExpenseVersionConflictError();
    }

    const updated = await this.findById(id, scope, client);
    return updated!;
  }

  async voidExpense(
    id: string,
    scope: { operatingCompanyId: string },
    data: VoidExpenseData,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseRecord> {
    const client = tx ?? this.prisma;
    const result = await client.expense.updateMany({
      where: {
        id,
        operatingCompanyId: scope.operatingCompanyId,
        version: expectedVersion,
        status: 'ACTIVE',
      },
      data: {
        status: 'VOIDED',
        voidReason: data.voidReason,
        voidedBy: data.voidedBy,
        voidedByName: data.voidedByName ?? null,
        voidedAt: data.voidedAt,
        updatedBy: data.updatedBy,
        ...(data.updatedByName !== undefined ? { updatedByName: data.updatedByName } : {}),
        version: { increment: 1 },
      },
    });

    if (result.count === 0) {
      const existing = await client.expense.findFirst({
        where: { id, operatingCompanyId: scope.operatingCompanyId },
      });
      if (!existing) {
        throw new ExpenseNotFoundError(id);
      }
      if (existing.status === 'VOIDED') {
        throw new ExpenseAlreadyVoidedError();
      }
      throw new ExpenseVersionConflictError();
    }

    const updated = await this.findById(id, scope, client);
    return updated!;
  }

  async list(
    filter: ExpenseListFilter,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseListResult> {
    const client = tx ?? this.prisma;

    const dateFilter: Prisma.DateTimeFilter | undefined =
      filter.dateFrom || filter.dateTo
        ? {
            ...(filter.dateFrom ? { gte: new Date(filter.dateFrom) } : {}),
            ...(filter.dateTo ? { lte: new Date(filter.dateTo) } : {}),
          }
        : undefined;

    const where: Prisma.ExpenseWhereInput = {
      operatingCompanyId: filter.operatingCompanyId,
      ...(filter.branchId ? { branchId: filter.branchId } : {}),
      ...(dateFilter ? { expenseDate: dateFilter } : {}),
      ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
      ...(filter.vehicleId ? { vehicleId: filter.vehicleId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
    };

    const whereActive: Prisma.ExpenseWhereInput = {
      ...where,
      status: 'ACTIVE',
    };

    const [total, activeAgg, items] = await Promise.all([
      client.expense.count({ where }),
      client.expense.aggregate({
        where: whereActive,
        _sum: { amount: true },
      }),
      client.expense.findMany({
        where,
        include: {
          category: true,
          vehicle: true,
        },
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
        skip: filter.offset ?? 0,
        take: filter.limit ?? 20,
      }),
    ]);

    const totalActiveAmount = Number(activeAgg._sum.amount ?? 0);

    return {
      items: items.map(toExpenseRecord),
      total,
      totalActiveAmount,
    };
  }
}
