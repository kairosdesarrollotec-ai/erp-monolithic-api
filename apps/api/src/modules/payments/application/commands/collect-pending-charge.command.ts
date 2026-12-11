import type { PendingChargePaymentMethod } from '../../domain/pending-charge-rules';

export class CollectPendingChargeCommand {
  constructor(
    public readonly chargeId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly method: PendingChargePaymentMethod,
    public readonly voucherDocumentId: string,
    public readonly amount?: number,
    public readonly operationNumber?: string,
    public readonly payerName?: string,
    public readonly payerDocumentNumber?: string,
  ) {}
}
