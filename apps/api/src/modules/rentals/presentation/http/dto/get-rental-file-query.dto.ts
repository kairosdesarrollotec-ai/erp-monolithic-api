import { IsUUID } from 'class-validator';

export class GetRentalFileQueryDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;
}
