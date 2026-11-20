import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateQuickInquiryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(['WHATSAPP', 'LLAMADA'])
  channel!: 'WHATSAPP' | 'LLAMADA';

  @IsString() @IsNotEmpty() @MaxLength(40)
  contactPhone!: string;

  @IsString() @IsNotEmpty()
  inquiryDetails!: string;

  @IsOptional() @IsString() @MaxLength(150)
  contactName?: string;

  @IsOptional() @IsString()
  inquiryDate?: string;
}
