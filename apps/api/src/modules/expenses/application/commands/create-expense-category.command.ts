import { ExpenseCategoryGroup } from '../../domain/expense.types';

export class CreateExpenseCategoryCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly code: string,
    public readonly name: string,
    public readonly group: ExpenseCategoryGroup,
    public readonly requiresVehicle: boolean,
  ) {}
}
