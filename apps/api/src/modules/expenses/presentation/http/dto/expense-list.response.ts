import { ExpenseResponse } from './expense.response';

export interface ExpenseListResponse {
  items: ExpenseResponse[];
  total: number;
  totalActiveAmount: number;
  limit: number;
  offset: number;
}
