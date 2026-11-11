import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  EXPENSE_DESCRIPTION_MAX_LENGTH,
  EXPENSE_DESCRIPTION_MIN_LENGTH,
  EXPENSE_OPERATION_NUMBER_MAX_LENGTH,
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_PROVIDER_MAX_LENGTH,
  ExpensePaymentMethod,
} from '../../../domain/expense.types';

export class UpdateExpenseDto {
  @IsOptional()
  @IsString()
  @MinLength(EXPENSE_DESCRIPTION_MIN_LENGTH)
  @MaxLength(EXPENSE_DESCRIPTION_MAX_LENGTH)
  description?: string;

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
}
