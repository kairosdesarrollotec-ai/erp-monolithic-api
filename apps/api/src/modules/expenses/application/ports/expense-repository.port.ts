import type { Prisma } from '@prisma/client';
import {
  ExpenseListFilter,
  ExpensePaymentMethod,
  ExpenseRecord,
  ExpenseStatus,
} from '../../domain/expense.types';

export interface CreateExpenseData {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  categoryId: string;
  expenseDate: Date;
  amount: number;
  currency: string;
  provider?: string | null;
  description: string;
  vehicleId?: string | null;
  voucherDocumentId: string;
  voucherFileType?: string | null;
  paymentMethod?: ExpensePaymentMethod | null;
  paymentOperationNumber?: string | null;
  status?: ExpenseStatus;
  createdBy: string;
  createdByName?: string | null;
  updatedBy: string;
  updatedByName?: string | null;
}

export interface UpdateExpenseMinorData {
  description?: string;
  provider?: string | null;
  paymentMethod?: ExpensePaymentMethod | null;
  paymentOperationNumber?: string | null;
  updatedBy: string;
  updatedByName?: string | null;
}

export interface VoidExpenseData {
  voidReason: string;
  voidedBy: string;
  voidedByName?: string | null;
  voidedAt: Date;
  updatedBy: string;
  updatedByName?: string | null;
}

export interface ExpenseListResult {
  items: ExpenseRecord[];
  total: number;
  totalActiveAmount: number;
}

export abstract class ExpenseRepositoryPort {
  abstract create(data: CreateExpenseData, tx?: Prisma.TransactionClient): Promise<ExpenseRecord>;

  abstract findById(
    id: string,
    scope?: { operatingCompanyId?: string },
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseRecord | null>;

  abstract updateMinorData(
    id: string,
    scope: { operatingCompanyId: string },
    data: UpdateExpenseMinorData,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseRecord>;

  abstract voidExpense(
    id: string,
    scope: { operatingCompanyId: string },
    data: VoidExpenseData,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseRecord>;

  abstract list(
    filter: ExpenseListFilter,
    tx?: Prisma.TransactionClient,
  ): Promise<ExpenseListResult>;
}
