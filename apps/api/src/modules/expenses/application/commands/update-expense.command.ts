import { ExpensePaymentMethod } from '../../domain/expense.types';

export class UpdateExpenseCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly id: string,
    public readonly companyId: string,
    public readonly ifMatchVersion: number,
    public readonly description?: string,
    public readonly provider?: string | null,
    public readonly paymentMethod?: ExpensePaymentMethod | null,
    public readonly operationNumber?: string | null,
    public readonly actorName?: string | null,
    public readonly actorEmail?: string | null,
  ) {}
}
