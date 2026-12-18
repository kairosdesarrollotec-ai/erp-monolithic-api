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
  ValidateNested,
} from 'class-validator';
import type { VehicleTransmission } from '../../../../fleet/domain/vehicle';
import { Type } from 'class-transformer';
import { ProspectDto } from './register-inquiry.dto';

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class CompleteQuickInquiryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @ValidateNested() @Type(() => ProspectDto) prospect?: ProspectDto;

  @IsString() @IsNotEmpty() @MaxLength(200)
  destination!: string;

  /** #38: referencia opcional al catálogo de destinos de Ayacucho. */
  @IsOptional() @IsUUID()
  destinationId?: string;

  @IsInt() @IsPositive()
  estimatedDays!: number;

  @IsOptional() @IsBoolean()
  touristUse?: boolean;

  @IsOptional() @Matches(ISO_DATE_ONLY, { message: 'travelStartDate debe tener formato YYYY-MM-DD.' })
  travelStartDate?: string;

  @IsOptional() @IsInt() @IsPositive()
  partySize?: number;

  @IsOptional() @IsBoolean()
  isDirtRoad?: boolean;

  @IsOptional() @IsIn(['MANUAL', 'AUTOMATIC'], { message: 'requestedTransmission debe ser MANUAL o AUTOMATIC.' })
  requestedTransmission?: VehicleTransmission | null;
}
