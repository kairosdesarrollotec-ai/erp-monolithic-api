export class CompleteTaskStepCommand {
  constructor(
    public readonly taskId: string,
    public readonly stepId: string,
    public readonly done: boolean,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion?: number,
  ) {}
}
