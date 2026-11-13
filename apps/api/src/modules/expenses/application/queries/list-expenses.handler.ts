import { Injectable } from '@nestjs/common';
import { ExpenseRepositoryPort } from '../ports/expense-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { ListExpensesQuery } from './list-expenses.query';
import { ExpenseRecord, EXPENSE_LIST_DEFAULT_LIMIT } from '../../domain/expense.types';

export interface ListExpensesResult {
  items: ExpenseRecord[];
  total: number;
  totalActiveAmount: number;
  limit: number;
  offset: number;
}

@Injectable()
export class ListExpensesHandler {
  constructor(
    private readonly expenseRepository: ExpenseRepositoryPort,
    private readonly accessService: ExpenseAccessService,
  ) {}

  async execute(query: ListExpensesQuery): Promise<ListExpensesResult> {
    const ctx = await this.accessService.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
      action: 'READ',
    });

    const limit = query.limit ?? EXPENSE_LIST_DEFAULT_LIMIT;
    const offset = query.offset ?? 0;

    const result = await this.expenseRepository.list({
      operatingCompanyId: ctx.companyId,
      branchId: query.branchId,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      categoryId: query.categoryId,
      vehicleId: query.vehicleId,
      status: query.status,
      limit,
      offset,
    });

    return {
      items: result.items,
      total: result.total,
      totalActiveAmount: result.totalActiveAmount,
      limit,
      offset,
    };
  }
}
