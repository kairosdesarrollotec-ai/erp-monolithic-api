export class VoidExpenseCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly id: string,
    public readonly companyId: string,
    public readonly ifMatchVersion: number,
    public readonly reason: string,
    public readonly actorName?: string | null,
    public readonly actorEmail?: string | null,
  ) {}
}
