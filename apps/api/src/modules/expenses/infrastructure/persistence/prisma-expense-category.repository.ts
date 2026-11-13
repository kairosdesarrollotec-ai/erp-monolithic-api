import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  CreateExpenseCategoryData,
  ExpenseCategoryRepositoryPort,
  ListExpenseCategoriesFilter,
  UpdateExpenseCategoryData,
} from '../../application/ports/expense-category-repository.port';
import { ExpenseCategoryRecord } from '../../domain/expense.types';
import { toExpenseCategoryRecord } from './expense-persistence.mapper';

@Injectable()
export class PrismaExpenseCategoryRepository implements ExpenseCategoryRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    data: CreateExpenseCategoryData,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord> {
    const client = tx ?? this.prisma;
    const created = await client.expenseCategory.create({
      data: {
        organizationId: data.organizationId,
        operatingCompanyId: data.operatingCompanyId,
        code: data.code,
        name: data.name,
        group: data.group,
        requiresVehicle: data.requiresVehicle,
        active: data.active ?? true,
        createdBy: data.createdBy,
        updatedBy: data.updatedBy,
      },
    });
    return toExpenseCategoryRecord(created);
  }

  async findById(
    id: string,
    scope?: { operatingCompanyId?: string },
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord | null> {
    const client = tx ?? this.prisma;
    const found = scope?.operatingCompanyId
      ? await client.expenseCategory.findUnique({
          where: {
            id_operatingCompanyId: {
              id,
              operatingCompanyId: scope.operatingCompanyId,
            },
          },
        })
      : await client.expenseCategory.findUnique({
          where: { id },
        });
    return found ? toExpenseCategoryRecord(found) : null;
  }

  async findByCode(
    code: string,
    operatingCompanyId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord | null> {
    const client = tx ?? this.prisma;
    const found = await client.expenseCategory.findUnique({
      where: {
        operatingCompanyId_code: {
          operatingCompanyId,
          code,
        },
      },
    });
    return found ? toExpenseCategoryRecord(found) : null;
  }

  async update(
    id: string,
    scope: { operatingCompanyId: string },
    data: UpdateExpenseCategoryData,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord> {
    const client = tx ?? this.prisma;
    const updated = await client.expenseCategory.update({
      where: {
        id_operatingCompanyId: {
          id,
          operatingCompanyId: scope.operatingCompanyId,
        },
      },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.requiresVehicle !== undefined ? { requiresVehicle: data.requiresVehicle } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
        updatedBy: data.updatedBy,
      },
    });
    return toExpenseCategoryRecord(updated);
  }

  async list(
    filter: ListExpenseCategoriesFilter,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord[]> {
    const client = tx ?? this.prisma;
    const items = await client.expenseCategory.findMany({
      where: {
        operatingCompanyId: filter.operatingCompanyId,
        ...(filter.active !== undefined ? { active: filter.active } : {}),
        ...(filter.group !== undefined ? { group: filter.group } : {}),
      },
      orderBy: { name: 'asc' },
    });
    return items.map(toExpenseCategoryRecord);
  }
}
