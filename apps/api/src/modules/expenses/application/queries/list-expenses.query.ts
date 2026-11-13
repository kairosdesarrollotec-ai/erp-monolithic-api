import { ExpenseStatus } from '../../domain/expense.types';

export class ListExpensesQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId?: string,
    public readonly dateFrom?: string,
    public readonly dateTo?: string,
    public readonly categoryId?: string,
    public readonly vehicleId?: string,
    public readonly status?: ExpenseStatus,
    public readonly limit?: number,
    public readonly offset?: number,
  ) {}
}
