import { IsUUID } from 'class-validator';

export class ResetUserMfaDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;
}
