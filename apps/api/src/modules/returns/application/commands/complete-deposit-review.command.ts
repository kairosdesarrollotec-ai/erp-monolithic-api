import type { ManualAnswer } from '../../domain/deposit-review';

export class CompleteDepositReviewCommand {
  constructor(
    public readonly id: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion: number,
    public readonly manualAnswers: ManualAnswer[],
    public readonly notes?: string,
  ) {}
}
