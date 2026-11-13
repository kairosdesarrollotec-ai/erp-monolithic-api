import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class CompleteTaskStepDto {
  @IsUUID('4', { message: 'companyId debe ser un UUID v4 válido.' })
  companyId!: string;

  @IsUUID('4', { message: 'branchId debe ser un UUID v4 válido.' })
  branchId!: string;

  @IsOptional()
  @IsBoolean({ message: 'done debe ser booleano.' })
  done?: boolean;
}
