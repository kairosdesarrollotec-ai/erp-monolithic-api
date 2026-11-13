import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  EXPENSE_CATEGORY_NAME_MAX_LENGTH,
  EXPENSE_CATEGORY_NAME_MIN_LENGTH,
} from '../../../domain/expense.types';

export class UpdateExpenseCategoryDto {
  @IsOptional()
  @IsString()
  @MinLength(EXPENSE_CATEGORY_NAME_MIN_LENGTH)
  @MaxLength(EXPENSE_CATEGORY_NAME_MAX_LENGTH)
  name?: string;

  @IsOptional()
  @IsBoolean()
  requiresVehicle?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
