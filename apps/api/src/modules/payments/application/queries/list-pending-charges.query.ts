export class ListPendingChargesQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly status?: 'PENDING' | 'PAID' | 'WAIVED',
    public readonly limit: number = 20,
    public readonly offset: number = 0,
  ) {}
}
