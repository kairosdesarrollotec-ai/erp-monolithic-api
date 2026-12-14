import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { InquiryChannel, QUICK_INQUIRY_CHANNELS } from '../../../domain/inquiry-channel';

export class CreateQuickInquiryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(QUICK_INQUIRY_CHANNELS)
  channel!: InquiryChannel;

  @IsString() @IsNotEmpty() @MaxLength(40)
  contactPhone!: string;

  @IsString() @IsNotEmpty()
  inquiryDetails!: string;

  @IsOptional() @IsString() @MaxLength(150)
  contactName?: string;

  @IsOptional() @IsString()
  inquiryDate?: string;
}
