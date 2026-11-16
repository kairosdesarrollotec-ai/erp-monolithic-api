import { IsUUID } from 'class-validator';

export class ChangeUserRoleDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsUUID()
  roleId!: string;
}
