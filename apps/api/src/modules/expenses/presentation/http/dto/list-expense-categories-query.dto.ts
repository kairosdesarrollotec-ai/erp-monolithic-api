import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsUUID,
} from 'class-validator';
import {
  EXPENSE_CATEGORY_GROUPS,
  ExpenseCategoryGroup,
} from '../../../domain/expense.types';

export class ListExpenseCategoriesQueryDto {
  @IsUUID('4')
  companyId!: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
  )
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsEnum(EXPENSE_CATEGORY_GROUPS)
  group?: ExpenseCategoryGroup;
}
