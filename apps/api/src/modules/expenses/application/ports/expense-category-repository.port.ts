import type { Prisma } from '@prisma/client';
import { ExpenseCategoryRecord, ExpenseCategoryGroup } from '../../domain/expense.types';

export interface CreateExpenseCategoryData {
  organizationId: string;
  operatingCompanyId: string;
  code: string;
  name: string;
  group: ExpenseCategoryGroup;
  requiresVehicle: boolean;
  active?: boolean;
  createdBy: string;
  updatedBy: string;
}

export interface UpdateExpenseCategoryData {
  name?: string;
  requiresVehicle?: boolean;
  active?: boolean;
  updatedBy: string;
}

export interface ListExpenseCategoriesFilter {
  operatingCompanyId: string;
  active?: boolean;
  group?: ExpenseCategoryGroup;
}

export abstract class ExpenseCategoryRepositoryPort {
  abstract create(
    data: CreateExpenseCategoryData,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord>;

  abstract findById(
    id: string,
    scope?: { operatingCompanyId?: string },
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord | null>;

  abstract findByCode(
    code: string,
    operatingCompanyId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord | null>;

  abstract update(
    id: string,
    scope: { operatingCompanyId: string },
    data: UpdateExpenseCategoryData,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord>;

  abstract list(
    filter: ListExpenseCategoriesFilter,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseCategoryRecord[]>;
}
