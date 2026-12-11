import { calendarDateToString } from '../../../../common/time/lima-time';
import {
  resolveActorFields,
  type ResolvedActor,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { ExpenseCategoryRecord, ExpenseRecord } from '../../domain/expense.types';
import { ExpenseCategoryResponse } from './dto/expense-category.response';
import { ExpenseResponse } from './dto/expense.response';

export function toExpenseCategoryResponse(
  record: ExpenseCategoryRecord,
): ExpenseCategoryResponse {
  return {
    id: record.id,
    companyId: record.operatingCompanyId,
    code: record.code,
    name: record.name,
    group: record.group,
    requiresVehicle: record.requiresVehicle,
    active: record.active,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toExpenseResponse(
  record: ExpenseRecord,
  voucherUrl: string,
  actorsMap?: ReadonlyMap<string, ResolvedActor>,
): ExpenseResponse {
  const createdActor = resolveActorFields({
    uid: record.createdBy,
    actorsMap,
    fallbackName: record.createdByName,
  });
  const updatedActor = resolveActorFields({
    uid: record.updatedBy,
    actorsMap,
    fallbackName: record.updatedByName,
  });
  const voidedActor = resolveActorFields({
    uid: record.voidedBy,
    actorsMap,
    fallbackName: record.voidedByName,
  });
  return {
    id: record.id,
    companyId: record.operatingCompanyId,
    branchId: record.branchId,
    categoryId: record.categoryId,
    category: record.category ? toExpenseCategoryResponse(record.category) : null,
    amount: record.amount,
    currency: record.currency,
    expenseDate: calendarDateToString(record.expenseDate),
    description: record.description,
    provider: record.provider,
    paymentMethod: record.paymentMethod,
    operationNumber: record.paymentOperationNumber,
    vehicleId: record.vehicleId,
    vehiclePlate: record.vehiclePlate ?? null,
    voucherDocumentId: record.voucherDocumentId,
    voucherUrl,
    voucherFileType: record.voucherFileType,
    status: record.status,
    voidReason: record.voidReason,
    voidedBy: record.voidedBy,
    voidedByEmail: voidedActor.correo,
    voidedByName: voidedActor.nombre,
    voidedAt: record.voidedAt ? record.voidedAt.toISOString() : null,
    version: record.version,
    createdBy: record.createdBy,
    createdByEmail: createdActor.correo,
    createdByName: createdActor.nombre,
    createdAt: record.createdAt.toISOString(),
    updatedBy: record.updatedBy,
    updatedByEmail: updatedActor.correo,
    updatedByName: updatedActor.nombre,
    updatedAt: record.updatedAt.toISOString(),
  };
}
