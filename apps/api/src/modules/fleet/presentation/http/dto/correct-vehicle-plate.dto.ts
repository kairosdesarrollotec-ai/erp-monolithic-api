import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CorrectVehiclePlateDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(12)
  plate!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(300)
  reason!: string;
}
