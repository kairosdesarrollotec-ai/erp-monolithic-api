import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export const VEHICLE_RIO_DEFAULT_LIMIT = 20;
export const VEHICLE_RIO_MAX_LIMIT = 100;

export class ListVehicleRioQueryDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  processType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  processId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  severityGrade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  observationStatus?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(VEHICLE_RIO_MAX_LIMIT)
  limit?: number;

  @IsOptional()
  @IsDateString()
  cursorPerformedAt?: string;

  @IsOptional()
  @IsUUID()
  cursorId?: string;
}
