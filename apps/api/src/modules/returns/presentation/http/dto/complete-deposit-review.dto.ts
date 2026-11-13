import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { MANUAL_CHECK_KEYS } from '../../../domain/deposit-review';

export class DepositManualAnswerDto {
  @IsIn(MANUAL_CHECK_KEYS as unknown as string[])
  checkKey!: (typeof MANUAL_CHECK_KEYS)[number];

  @IsBoolean()
  applies!: boolean;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

/** BR-DEV-GAR-004/005: los puntos automáticos NO se aceptan del cliente; se recalculan en el servidor. */
export class CompleteDepositReviewDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsArray()
  @ArrayMinSize(5)
  @ValidateNested({ each: true })
  @Type(() => DepositManualAnswerDto)
  manualAnswers!: DepositManualAnswerDto[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
