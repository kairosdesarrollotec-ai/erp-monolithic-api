import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ListDestinationsQueryDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  province?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}
