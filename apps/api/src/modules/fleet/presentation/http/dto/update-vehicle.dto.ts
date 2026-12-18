import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { VehicleTransmission } from '../../../domain/vehicle';

export class UpdateVehicleDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional()
  @IsUUID()
  assignedBranchId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  brand?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  model?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2100)
  year?: number;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  dailyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'depositMinimum (garantia) debe ser un numero' })
  @Min(0, { message: 'depositMinimum (garantia) debe ser mayor o igual a 0' })
  depositMinimum?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'passengerCapacity debe ser un entero' })
  @Min(1, { message: 'passengerCapacity debe ser al menos 1' })
  @Max(60, { message: 'passengerCapacity no puede superar 60' })
  passengerCapacity?: number | null;

  /** Numero de asientos segun tarjeta de propiedad (1..60); no puede ser menor que passengerCapacity. */
  @IsOptional()
  @IsInt({ message: 'seatCount debe ser un entero' })
  @Min(1, { message: 'seatCount debe ser al menos 1' })
  @Max(60, { message: 'seatCount no puede superar 60' })
  seatCount?: number;

  /** URL HTTPS de Google Cloud Storage del video 360 del vehiculo. */
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_tld: true })
  @Matches(/^https:\/\/storage\.googleapis\.com\//, { message: 'video360Url must be a Google Cloud Storage HTTPS URL' })
  video360Url?: string;

  /** Datos que pide la plantilla del contrato (#64/#79). Solo Gerencia los modifica (FLEET.MANAGE_THIRD_PATH). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  chassisSerial?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  engineNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bodyType?: string;

  /** Codigo interno del vehiculo (V3 de VR-GA-CT-PN-V3-VS.13). */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  internalCode?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  initialOdometerKm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  washPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  extensionRate1To3Hours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  extensionRate4To5Hours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  kmPerDay?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  kmPenaltyPerKm?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'fuelPrice (precio del combustible) debe ser un numero' })
  @Min(0, { message: 'fuelPrice (precio del combustible) debe ser mayor o igual a 0' })
  fuelPrice?: number;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_tld: true })
  @Matches(/^https:\/\/storage\.googleapis\.com\//, {
    message: 'photoUrl must be a Google Cloud Storage HTTPS URL',
  })
  photoUrl?: string;

  /**
   * DEC-ALQ-THIRDPATH-001: marca el vehiculo como "de menor costo relativo" elegible para la tercera via notarial.
   * Solo Gerencia (accion FLEET.MANAGE_THIRD_PATH, editable en ADM-02); otro rol recibe 403.
   */
  @IsOptional()
  @IsBoolean()
  thirdPathEligible?: boolean;

  /** Transmision del vehiculo (MANUAL | AUTOMATIC); omitida = no cambia. */
  @IsOptional()
  @IsIn(['MANUAL', 'AUTOMATIC'], { message: 'transmission debe ser MANUAL o AUTOMATIC' })
  transmission?: VehicleTransmission;

  @IsOptional()
  @IsBoolean()
  suitableForTrocha?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  rateNormal?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  ratePlus?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  rateLibre?: number;

  @Type(() => Number)
  @IsNumber({}, { message: 'fuelPenaltyPerLine debe ser un número' })
  @Min(0.01, { message: 'fuelPenaltyPerLine es obligatorio y debe ser mayor a 0.' })
  fuelPenaltyPerLine!: number;

  /**
   * 2026-12-04: entero 1..64. Validado en UpdateVehicleHandler (422 FUEL_MAX_LINES_REQUIRED si es inválido
   * y 409 FUEL_MAX_LINES_CONFLICT si existen lecturas RNC por encima del nuevo tope).
   */
  @IsOptional()
  fuelMaxLines?: number | null;

  /** Deprecado en favor de fuelMaxLines. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  fuelLevelLinesCapacity?: number;
}
