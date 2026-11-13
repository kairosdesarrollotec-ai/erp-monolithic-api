export class GetVehicleMonthlyQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string | undefined,
    public readonly month: string,
  ) {}
}
