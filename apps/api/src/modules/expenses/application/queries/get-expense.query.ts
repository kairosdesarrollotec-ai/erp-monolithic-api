export class GetExpenseQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly id: string,
    public readonly companyId?: string,
  ) {}
}
