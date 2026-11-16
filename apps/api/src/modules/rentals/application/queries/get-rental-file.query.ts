export class GetRentalFileQuery {
  constructor(
    public readonly id: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly firebaseUid: string,
  ) {}
}
