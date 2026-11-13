import {
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  EXPENSE_DEFAULT_CURRENCY,
  EXPENSE_DESCRIPTION_MAX_LENGTH,
  EXPENSE_DESCRIPTION_MIN_LENGTH,
  EXPENSE_OPERATION_NUMBER_MAX_LENGTH,
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_PROVIDER_MAX_LENGTH,
  ExpensePaymentMethod,
} from '../../../domain/expense.types';

export class CreateExpenseDto {
  @IsUUID('4')
  companyId!: string;

  @IsUUID('4')
  branchId!: string;

  @IsUUID('4')
  categoryId!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  @IsIn([EXPENSE_DEFAULT_CURRENCY])
  currency?: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'expenseDate debe tener formato YYYY-MM-DD' })
  expenseDate!: string;

  @IsString()
  @MinLength(EXPENSE_DESCRIPTION_MIN_LENGTH)
  @MaxLength(EXPENSE_DESCRIPTION_MAX_LENGTH)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(EXPENSE_PROVIDER_MAX_LENGTH)
  provider?: string | null;

  @IsOptional()
  @IsEnum(EXPENSE_PAYMENT_METHODS)
  paymentMethod?: ExpensePaymentMethod | null;

  @IsOptional()
  @IsString()
  @MaxLength(EXPENSE_OPERATION_NUMBER_MAX_LENGTH)
  operationNumber?: string | null;

  @IsOptional()
  @IsUUID('4')
  vehicleId?: string | null;

  @IsUUID('4')
  voucherDocumentId!: string;

  @IsOptional()
  @IsString()
  voucherFileType?: string | null;
}
