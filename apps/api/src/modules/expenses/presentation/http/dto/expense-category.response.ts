import { ExpenseCategoryGroup } from '../../../domain/expense.types';

export interface ExpenseCategoryResponse {
  id: string;
  companyId: string;
  code: string;
  name: string;
  group: ExpenseCategoryGroup;
  requiresVehicle: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
