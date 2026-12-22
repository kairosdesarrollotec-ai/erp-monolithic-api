import { IsIn, IsUUID } from 'class-validator';

export class ClassifyOperationalObservationDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsIn(['LEVE', 'MODERADA', 'GRAVE'])
  severityGrade!: 'LEVE' | 'MODERADA' | 'GRAVE';
}
