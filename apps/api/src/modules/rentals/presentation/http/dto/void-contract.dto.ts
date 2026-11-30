import { IsNotEmpty, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class VoidContractDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  reason!: string;

  @IsOptional()
  @IsString()
  authorizedBy?: string;
}
