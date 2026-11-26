import { ExpensePaymentMethod } from '../../domain/expense.types';

export class CreateExpenseCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly categoryId: string,
    public readonly amount: number,
    public readonly currency: string,
    public readonly expenseDate: string, // YYYY-MM-DD
    public readonly description: string,
    public readonly voucherDocumentId: string,
    public readonly provider?: string | null,
    public readonly paymentMethod?: ExpensePaymentMethod | null,
    public readonly operationNumber?: string | null,
    public readonly vehicleId?: string | null,
    public readonly voucherFileType?: string | null,
    public readonly actorName?: string | null,
    public readonly actorEmail?: string | null,
  ) {}
}
