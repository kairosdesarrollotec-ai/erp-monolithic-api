import { Injectable } from '@nestjs/common';
import { ExpenseRepositoryPort } from '../ports/expense-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { GetExpenseQuery } from './get-expense.query';
import { ExpenseRecord } from '../../domain/expense.types';
import { ExpenseNotFoundError } from '../../domain/expense-errors';

@Injectable()
export class GetExpenseHandler {
  constructor(
    private readonly expenseRepository: ExpenseRepositoryPort,
    private readonly accessService: ExpenseAccessService,
  ) {}

  async execute(query: GetExpenseQuery): Promise<ExpenseRecord> {
    if (query.companyId) {
      const ctx = await this.accessService.authorize({
        firebaseUid: query.firebaseUid,
        companyId: query.companyId,
        action: 'READ',
      });
      const expense = await this.expenseRepository.findById(query.id, {
        operatingCompanyId: ctx.companyId,
      });
      if (!expense) {
        throw new ExpenseNotFoundError(query.id);
      }
      return expense;
    }

    const expense = await this.expenseRepository.findById(query.id);
    if (!expense) {
      throw new ExpenseNotFoundError(query.id);
    }

    await this.accessService.authorize({
      firebaseUid: query.firebaseUid,
      companyId: expense.operatingCompanyId,
      branchId: expense.branchId,
      action: 'READ',
    });

    return expense;
  }
}
