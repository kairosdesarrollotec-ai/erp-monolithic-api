import { IsIn, IsInt, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import {
  EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES,
  MAX_EXPENSE_VOUCHER_BYTES,
} from '../../../domain/expense.types';

export class RequestExpenseVoucherUploadUrlDto {
  @IsUUID('4')
  companyId!: string;

  @IsUUID('4')
  branchId!: string;

  @IsIn(EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES)
  contentType!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_EXPENSE_VOUCHER_BYTES)
  sizeBytes!: number;
}
