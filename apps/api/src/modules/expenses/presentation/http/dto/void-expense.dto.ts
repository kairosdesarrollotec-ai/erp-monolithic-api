import { IsString, MaxLength, MinLength } from 'class-validator';
import {
  EXPENSE_VOID_REASON_MAX_LENGTH,
  EXPENSE_VOID_REASON_MIN_LENGTH,
} from '../../../domain/expense.types';

export class VoidExpenseDto {
  @IsString()
  @MinLength(EXPENSE_VOID_REASON_MIN_LENGTH)
  @MaxLength(EXPENSE_VOID_REASON_MAX_LENGTH)
  reason!: string;
}
