export class CreateTaskCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly employeeId: string,
    public readonly title: string,
    public readonly steps: string[],
    public readonly dueDateLima?: string,
  ) {}
}
