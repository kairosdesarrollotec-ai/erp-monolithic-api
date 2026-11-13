export class ExpenseVoucherUploadUrlResponse {
  documentId!: string;
  uploadUrl!: string;
  expiresAt!: string;
  headers?: Record<string, string>;
}
