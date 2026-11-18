import { IsDateString, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

export class RoleIndicatorsQueryDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsDateString()
  dateFrom!: string;

  @IsDateString()
  dateTo!: string;

  @IsOptional()
  @IsIn(['CUSTOMER_SERVICE', 'ADMINISTRATIVE', 'OPERATIONAL', 'ALL'])
  role?: 'CUSTOMER_SERVICE' | 'ADMINISTRATIVE' | 'OPERATIONAL' | 'ALL';

  @IsOptional()
  @IsString()
  targetUserId?: string;
}
