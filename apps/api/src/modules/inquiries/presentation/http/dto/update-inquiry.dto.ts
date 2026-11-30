import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { InquiryChannel } from '../../../domain/inquiry-channel';

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class UpdateInquiryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional()
  @IsIn(['WHATSAPP', 'LLAMADA', 'PRESENCIAL', 'WEB', 'REDES'])
  channel?: InquiryChannel;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsBoolean()
  touristUse?: boolean;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  destination?: string;

  @IsOptional()
  @IsInt()
  @IsPositive()
  estimatedDays?: number;

  @IsOptional()
  @Matches(ISO_DATE_ONLY, { message: 'travelStartDate debe tener formato YYYY-MM-DD.' })
  travelStartDate?: string;

  @IsOptional()
  @IsInt()
  @IsPositive()
  partySize?: number;

  @IsOptional()
  @IsBoolean()
  isDirtRoad?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  contactName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  contactPhone?: string;

  @IsOptional()
  @IsString()
  inquiryDetails?: string;
}
