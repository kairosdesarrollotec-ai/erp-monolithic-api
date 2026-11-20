export class SubsanateOperationalObservationCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly recordId: string,
    public readonly subsanacionAction: string,
    public readonly actorName?: string,
  ) {}
}
