export class ExtendReservationHoldCommand {
  constructor(
    public readonly id: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly reason: string,
    public readonly additionalMinutes?: number,
  ) {}
}
