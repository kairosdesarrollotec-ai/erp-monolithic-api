import { ExpenseCategoryGroup } from '../../domain/expense.types';

export class ListExpenseCategoriesQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly active?: boolean,
    public readonly group?: ExpenseCategoryGroup,
  ) {}
}
