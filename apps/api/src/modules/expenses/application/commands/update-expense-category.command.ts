export class UpdateExpenseCategoryCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly id: string,
    public readonly companyId?: string,
    public readonly name?: string,
    public readonly requiresVehicle?: boolean,
    public readonly active?: boolean,
  ) {}
}
