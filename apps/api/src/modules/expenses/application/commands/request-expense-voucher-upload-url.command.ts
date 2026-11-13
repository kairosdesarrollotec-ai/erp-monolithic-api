export class RequestExpenseVoucherUploadUrlCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly contentType: string,
    public readonly fileName: string,
    public readonly sizeBytes: number,
  ) {}
}
