export class VoidContractNumberCommand {
  constructor(
    public readonly rentalId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly reason: string,
    public readonly authorizedBy?: string,
  ) {}
}
