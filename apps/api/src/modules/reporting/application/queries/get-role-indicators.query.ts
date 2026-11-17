export class GetRoleIndicatorsQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly dateFrom: Date,
    public readonly dateTo: Date,
    public readonly roleCategory?: 'CUSTOMER_SERVICE' | 'ADMINISTRATIVE' | 'OPERATIONAL' | 'ALL',
    public readonly targetUserId?: string,
  ) {}
}
