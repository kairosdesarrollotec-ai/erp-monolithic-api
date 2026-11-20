import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class SubsanateOperationalObservationDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsString()
  @IsNotEmpty()
  subsanacionAction!: string;

  @IsOptional()
  @IsString()
  actorName?: string;
}
