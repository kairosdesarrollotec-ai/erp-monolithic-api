import { IsString, IsUUID, MinLength } from 'class-validator';

export class RejectExtensionDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;
  @IsString()
  @MinLength(5)
  reason!: string;
}
