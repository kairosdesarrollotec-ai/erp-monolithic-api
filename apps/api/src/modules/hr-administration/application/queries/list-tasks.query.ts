export class ListTasksQuery {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly employeeId?: string,
    public readonly status?: 'PENDIENTE' | 'HECHO',
    public readonly overdue?: boolean,
  ) {}
}
