import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class PrintRentalContractDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsOptional()
  @IsBoolean()
  preview?: boolean;
}
