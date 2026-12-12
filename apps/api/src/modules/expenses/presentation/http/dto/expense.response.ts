import {
  ExpensePaymentMethod,
  ExpenseStatus,
} from '../../../domain/expense.types';
import { ExpenseCategoryResponse } from './expense-category.response';

export interface ExpenseResponse {
  id: string;
  companyId: string;
  branchId: string;
  categoryId: string;
  category: ExpenseCategoryResponse | null;
  amount: number;
  currency: string;
  expenseDate: string; // YYYY-MM-DD (America/Lima)
  description: string;
  provider: string | null;
  paymentMethod: ExpensePaymentMethod | null;
  operationNumber: string | null;
  vehicleId: string | null;
  vehiclePlate: string | null;
  voucherDocumentId: string;
  voucherUrl: string;
  voucherFileType: string | null;
  status: ExpenseStatus;
  voidReason: string | null;
  voidedBy: string | null;
  voidedByEmail?: string | null;
  voidedByName?: string | null;
  voidedAt: string | null;
  version: number;
  createdBy: string;
  createdByEmail?: string | null;
  createdByName?: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedByEmail?: string | null;
  updatedByName?: string | null;
  updatedAt: string;
  /** H-N21 (10-dic-2026): solo incluido cuando el actor tiene AUDIT.VIEW_ACTORS (Gerencia / Admin). */
  registradoPor?: { id: string; correo?: string | null; nombre: string } | null;
  registradoEn?: string | null;
}
