import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import {
  VEHICLE_DOCUMENT_ALLOWED_CONTENT_TYPES,
  VEHICLE_DOCUMENT_TYPES,
} from '../../../domain/vehicle-document';

/** POST /fleet/vehicles/:vehicleId/documents/upload-session */
export class RequestVehicleDocumentUploadSessionDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn([...VEHICLE_DOCUMENT_TYPES], { message: 'type debe ser PROPERTY_CARD, SOAT o TECHNICAL_REVIEW' })
  type!: string;

  @IsIn([...VEHICLE_DOCUMENT_ALLOWED_CONTENT_TYPES], {
    message: 'contentType debe ser application/pdf, image/jpeg, image/png o image/webp',
  })
  contentType!: string;

  /** El máximo (10 MB) lo valida el handler para responder 413. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sizeBytes!: number;
}

/** PUT /fleet/vehicles/:vehicleId/documents/:type */
export class UpsertVehicleDocumentDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsString()
  @MaxLength(2048)
  objectUrl!: string;

  @IsIn([...VEHICLE_DOCUMENT_ALLOWED_CONTENT_TYPES], {
    message: 'contentType debe ser application/pdf, image/jpeg, image/png o image/webp',
  })
  contentType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string | null;

  /** YYYY-MM-DD; obligatoria para SOAT y TECHNICAL_REVIEW (la valida el handler). Se aceptan fechas pasadas. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'expiresAt debe tener el formato AAAA-MM-DD' })
  expiresAt?: string | null;

  /** Concurrencia optimista opcional: versión actual del documento que vio el cliente. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}
