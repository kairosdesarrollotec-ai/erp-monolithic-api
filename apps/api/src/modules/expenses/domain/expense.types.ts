export type ExpenseStatus = 'ACTIVE' | 'VOIDED';

export type ExpenseCategoryGroup = 'SERVICIOS_BASICOS' | 'MANTENIMIENTO_VEHICULO' | 'OTROS';

export type ExpensePaymentMethod = 'TRANSFERENCIA' | 'DEPOSITO' | 'PLIN' | 'YAPE' | 'EFECTIVO' | 'POS';

export type ExpenseAction = 'READ' | 'CREATE' | 'VOID' | 'MANAGE_CATEGORIES';

export const EXPENSE_STATUSES: readonly ExpenseStatus[] = ['ACTIVE', 'VOIDED'] as const;

export const EXPENSE_CATEGORY_GROUPS: readonly ExpenseCategoryGroup[] = [
  'SERVICIOS_BASICOS',
  'MANTENIMIENTO_VEHICULO',
  'OTROS',
] as const;

export const EXPENSE_PAYMENT_METHODS: readonly ExpensePaymentMethod[] = [
  'TRANSFERENCIA',
  'DEPOSITO',
  'PLIN',
  'YAPE',
  'EFECTIVO',
  'POS',
] as const;

export const EXPENSE_DEFAULT_CURRENCY = 'PEN';
export const EXPENSE_DESCRIPTION_MIN_LENGTH = 5;
export const EXPENSE_DESCRIPTION_MAX_LENGTH = 500;
export const EXPENSE_VOID_REASON_MIN_LENGTH = 5;
export const EXPENSE_VOID_REASON_MAX_LENGTH = 500;
export const EXPENSE_PROVIDER_MAX_LENGTH = 150;
export const EXPENSE_OPERATION_NUMBER_MAX_LENGTH = 60;
export const EXPENSE_CATEGORY_CODE_MIN_LENGTH = 2;
export const EXPENSE_CATEGORY_CODE_MAX_LENGTH = 50;
export const EXPENSE_CATEGORY_NAME_MIN_LENGTH = 2;
export const EXPENSE_CATEGORY_NAME_MAX_LENGTH = 150;
export const EXPENSE_LIST_DEFAULT_LIMIT = 20;
export const EXPENSE_LIST_MAX_LIMIT = 100;

export const EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'application/pdf',
] as const;

export type ExpenseVoucherContentType = (typeof EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES)[number];

export const MAX_EXPENSE_VOUCHER_BYTES = 12 * 1024 * 1024; // 12 MB (mismo límite de fotos de returns)

export interface ExpenseCategoryRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  code: string;
  name: string;
  group: ExpenseCategoryGroup;
  requiresVehicle: boolean;
  active: boolean;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  updatedBy: string;
}

export interface ExpenseRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  categoryId: string;
  category?: ExpenseCategoryRecord | null;
  expenseDate: Date; // stored as @db.Date (midnight UTC)
  amount: number; // decimal converted to number
  currency: string;
  provider: string | null;
  description: string;
  vehicleId: string | null;
  vehiclePlate?: string | null;
  voucherDocumentId: string;
  voucherFileType: string | null;
  paymentMethod: ExpensePaymentMethod | null;
  paymentOperationNumber: string | null;
  status: ExpenseStatus;
  voidReason: string | null;
  voidedBy: string | null;
  voidedByName?: string | null;
  voidedAt: Date | null;
  createdAt: Date;
  createdBy: string;
  createdByName?: string | null;
  updatedAt: Date;
  updatedBy: string;
  updatedByName?: string | null;
  version: number;
}

export interface ExpenseListFilter {
  operatingCompanyId: string;
  branchId?: string;
  dateFrom?: string; // YYYY-MM-DD
  dateTo?: string; // YYYY-MM-DD
  categoryId?: string;
  vehicleId?: string;
  status?: ExpenseStatus;
  limit?: number;
  offset?: number;
}
