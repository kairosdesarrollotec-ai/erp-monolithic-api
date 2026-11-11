import { IsIn, IsInt, IsPositive, IsUUID, Max } from 'class-validator';

const ALLOWED_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

export class RequestTemplateUploadUrlDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsIn(ALLOWED_CONTENT_TYPES)
  contentType!: string;

  @IsInt()
  @IsPositive()
  @Max(20 * 1024 * 1024) // 20 MB (TDD-TPL §7); ya no se firma x-goog-content-length-range (H-02)
  contentLength!: number;
}
