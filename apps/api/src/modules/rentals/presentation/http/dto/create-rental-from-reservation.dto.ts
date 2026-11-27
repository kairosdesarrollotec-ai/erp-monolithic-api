import { IsIn, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class CreateRentalFromReservationDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional()
  @IsIn(['NORMAL', 'PLUS', 'LIBRE'])
  planCode?: string;

  @IsOptional()
  @IsString()
  @MinLength(5)
  lateArrivalReason?: string;
}
