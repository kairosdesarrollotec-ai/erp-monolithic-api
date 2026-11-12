import { IsIn, IsNumber, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { MANUAL_DEDUCTION_TYPES } from '../../../domain/deposit-review';

/** BR-DEV-GAR-006: monto y motivo obligatorios (motivo mínimo 3 caracteres). */
export class RegisterManualDeductionDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(MANUAL_DEDUCTION_TYPES as unknown as string[])
  type!: (typeof MANUAL_DEDUCTION_TYPES)[number];

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
