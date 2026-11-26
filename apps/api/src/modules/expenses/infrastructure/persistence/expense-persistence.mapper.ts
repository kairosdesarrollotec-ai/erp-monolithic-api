import type {
  Expense as PrismaExpense,
  ExpenseCategory as PrismaExpenseCategory,
  Vehicle as PrismaVehicle,
} from '@prisma/client';
import {
  ExpenseCategoryGroup,
  ExpenseCategoryRecord,
  ExpensePaymentMethod,
  ExpenseRecord,
  ExpenseStatus,
} from '../../domain/expense.types';

export function toExpenseCategoryRecord(
  entity: PrismaExpenseCategory,
): ExpenseCategoryRecord {
  return {
    id: entity.id,
    organizationId: entity.organizationId,
    operatingCompanyId: entity.operatingCompanyId,
    code: entity.code,
    name: entity.name,
    group: entity.group as ExpenseCategoryGroup,
    requiresVehicle: entity.requiresVehicle,
    active: entity.active,
    createdAt: entity.createdAt,
    createdBy: entity.createdBy,
    updatedAt: entity.updatedAt,
    updatedBy: entity.updatedBy,
  };
}

export type PrismaExpenseWithRelations = PrismaExpense & {
  category?: PrismaExpenseCategory | null;
  vehicle?: PrismaVehicle | null;
};

export function toExpenseRecord(entity: PrismaExpenseWithRelations): ExpenseRecord {
  return {
    id: entity.id,
    organizationId: entity.organizationId,
    operatingCompanyId: entity.operatingCompanyId,
    branchId: entity.branchId,
    categoryId: entity.categoryId,
    category: entity.category ? toExpenseCategoryRecord(entity.category) : null,
    expenseDate: entity.expenseDate,
    amount: Number(entity.amount),
    currency: entity.currency,
    provider: entity.provider,
    description: entity.description,
    vehicleId: entity.vehicleId,
    vehiclePlate: entity.vehicle?.plate ?? null,
    voucherDocumentId: entity.voucherDocumentId,
    voucherFileType: entity.voucherFileType,
    paymentMethod: (entity.paymentMethod as ExpensePaymentMethod | null) ?? null,
    paymentOperationNumber: entity.paymentOperationNumber,
    status: entity.status as ExpenseStatus,
    voidReason: entity.voidReason,
    voidedBy: entity.voidedBy,
    voidedByName: entity.voidedByName ?? null,
    voidedAt: entity.voidedAt,
    createdAt: entity.createdAt,
    createdBy: entity.createdBy,
    createdByName: entity.createdByName ?? null,
    updatedAt: entity.updatedAt,
    updatedBy: entity.updatedBy,
    updatedByName: entity.updatedByName ?? null,
    version: entity.version,
  };
}
