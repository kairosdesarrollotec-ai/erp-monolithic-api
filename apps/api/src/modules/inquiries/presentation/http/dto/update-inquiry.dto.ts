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
  ValidateIf,
} from 'class-validator';
import type { VehicleTransmission } from '../../../../fleet/domain/vehicle';
import { INQUIRY_CHANNELS, InquiryChannel } from '../../../domain/inquiry-channel';

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class UpdateInquiryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional()
  @IsIn(INQUIRY_CHANNELS)
  channel?: InquiryChannel;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsBoolean()
  touristUse?: boolean;

  /** Campo obligatorio cuando se incluye: no admite null ni cadena vacía. */
  @ValidateIf((o: UpdateInquiryDto) => o.destination !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  destination?: string;

  /** #38: referencia opcional al catálogo de destinos (null explícito limpia a texto libre). */
  @IsOptional()
  @IsUUID()
  destinationId?: string | null;

  /** Campo validado cuando se incluye: no admite null ni valores <= 0. */
  @ValidateIf((o: UpdateInquiryDto) => o.estimatedDays !== undefined)
  @IsInt()
  @IsPositive()
  estimatedDays?: number;

  /** Opcional: enviar null explícito borra el valor; ausente (undefined) conserva el valor actual. */
  @IsOptional()
  @Matches(ISO_DATE_ONLY, { message: 'travelStartDate debe tener formato YYYY-MM-DD.' })
  travelStartDate?: string | null;

  /** Opcional: enviar null explícito borra el valor; ausente (undefined) conserva el valor actual. */
  @IsOptional()
  @IsInt()
  @IsPositive()
  partySize?: number | null;

  @IsOptional()
  @IsBoolean()
  isDirtRoad?: boolean;

  /** Transmision que pide el cliente (MANUAL | AUTOMATIC); null explícito = indistinto; ausente conserva el valor actual. */
  @IsOptional()
  @IsIn(['MANUAL', 'AUTOMATIC'], { message: 'requestedTransmission debe ser MANUAL o AUTOMATIC.' })
  requestedTransmission?: VehicleTransmission | null;

  /** Opcional: enviar null explícito borra el valor; ausente (undefined) conserva el valor actual. */
  @IsOptional()
  @IsString()
  @MaxLength(150)
  contactName?: string | null;

  /** Opcional: enviar null explícito borra el valor; ausente (undefined) conserva el valor actual. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  contactPhone?: string | null;

  /** Opcional: enviar null explícito borra el valor; ausente (undefined) conserva el valor actual. */
  @IsOptional()
  @IsString()
  inquiryDetails?: string | null;
}
