import { IsUUID, IsOptional, IsIn, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import type { PaymentMovementSource } from '../../../application/ports/payment-movement-repository.port';

export class ListPaymentMovementsQueryDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsOptional()
  @IsIn(['RESERVATION', 'GUARANTEE', 'RENT', 'PENDING_CHARGE'])
  source?: PaymentMovementSource;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
