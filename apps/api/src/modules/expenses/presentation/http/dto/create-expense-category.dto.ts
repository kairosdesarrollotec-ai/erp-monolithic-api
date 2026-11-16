import {
  IsBoolean,
  IsEnum,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  EXPENSE_CATEGORY_CODE_MAX_LENGTH,
  EXPENSE_CATEGORY_CODE_MIN_LENGTH,
  EXPENSE_CATEGORY_GROUPS,
  EXPENSE_CATEGORY_NAME_MAX_LENGTH,
  EXPENSE_CATEGORY_NAME_MIN_LENGTH,
  ExpenseCategoryGroup,
} from '../../../domain/expense.types';

export class CreateExpenseCategoryDto {
  @IsUUID('4')
  companyId!: string;

  @IsString()
  @MinLength(EXPENSE_CATEGORY_CODE_MIN_LENGTH)
  @MaxLength(EXPENSE_CATEGORY_CODE_MAX_LENGTH)
  code!: string;

  @IsString()
  @MinLength(EXPENSE_CATEGORY_NAME_MIN_LENGTH)
  @MaxLength(EXPENSE_CATEGORY_NAME_MAX_LENGTH)
  name!: string;

  @IsEnum(EXPENSE_CATEGORY_GROUPS)
  group!: ExpenseCategoryGroup;

  @IsBoolean()
  requiresVehicle!: boolean;
}
