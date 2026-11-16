import { IsIn, IsOptional, IsUUID } from 'class-validator';

export class ListTasksQueryDto {
  @IsUUID('4', { message: 'companyId debe ser un UUID v4 válido.' })
  companyId!: string;

  @IsUUID('4', { message: 'branchId debe ser un UUID v4 válido.' })
  branchId!: string;

  @IsOptional()
  @IsUUID('4', { message: 'employeeId debe ser un UUID v4 válido.' })
  employeeId?: string;

  @IsOptional()
  @IsIn(['PENDIENTE', 'HECHO'], { message: 'status debe ser PENDIENTE o HECHO.' })
  status?: 'PENDIENTE' | 'HECHO';

  @IsOptional()
  overdue?: string;
}
