import type { PaymentMovementSource } from '../ports/payment-movement-repository.port';

export class ListPaymentMovementsQuery {
  constructor(
    readonly firebaseUid: string,
    readonly companyId: string,
    readonly branchId: string,
    readonly source?: PaymentMovementSource,
    readonly limit: number = 20,
    readonly offset: number = 0,
  ) {}
}
