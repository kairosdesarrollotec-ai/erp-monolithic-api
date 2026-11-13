import { IsNotEmpty, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class VehicleMonthlyQueryDto {
  @IsUUID()
  @IsNotEmpty()
  companyId!: string;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^[0-9]{4}-[0-9]{2}$/, { message: 'month debe tener formato YYYY-MM' })
  month!: string;
}
