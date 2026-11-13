import { ForbiddenException, Injectable } from '@nestjs/common';
import { ExpenseCategoryRepositoryPort } from '../ports/expense-category-repository.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { ListExpenseCategoriesQuery } from './list-expense-categories.query';
import { ExpenseCategoryRecord } from '../../domain/expense.types';

@Injectable()
export class ListExpenseCategoriesHandler {
  constructor(
    private readonly categoryRepository: ExpenseCategoryRepositoryPort,
    private readonly accessService: ExpenseAccessService,
  ) {}

  async execute(query: ListExpenseCategoriesQuery): Promise<ExpenseCategoryRecord[]> {
    const ctx = await this.accessService.resolveContext({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
    });

    const [canRead, canManage] = await Promise.all([
      this.accessService.isAllowed(ctx, 'READ'),
      this.accessService.isAllowed(ctx, 'MANAGE_CATEGORIES'),
    ]);

    if (!canRead && !canManage) {
      throw new ForbiddenException(
        'Requiere permiso EXPENSE.READ o EXPENSE.MANAGE_CATEGORIES.',
      );
    }

    return this.categoryRepository.list({
      operatingCompanyId: ctx.companyId,
      active: query.active,
      group: query.group,
    });
  }
}
