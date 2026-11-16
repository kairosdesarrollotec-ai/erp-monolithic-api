export class ChangeUserRoleCommand {
  constructor(
    public readonly actorFirebaseUid: string,
    public readonly actorCompanyId: string,
    public readonly actorBranchId: string,
    public readonly assignmentId: string,
    public readonly newRoleId: string,
  ) {}
}
