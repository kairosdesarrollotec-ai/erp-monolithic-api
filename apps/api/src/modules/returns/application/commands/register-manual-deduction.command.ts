import type { ManualDeductionType } from '../../domain/deposit-review';

export class RegisterManualDeductionCommand {
  constructor(
    public readonly id: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion: number,
    public readonly type: ManualDeductionType,
    public readonly amount: number,
    public readonly reason: string,
  ) {}
}
