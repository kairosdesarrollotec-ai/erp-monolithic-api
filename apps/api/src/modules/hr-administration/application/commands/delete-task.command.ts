export class DeleteTaskCommand {
  constructor(
    public readonly taskId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion?: number,
  ) {}
}
