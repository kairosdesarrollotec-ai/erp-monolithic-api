import { IsIn, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import {
  RESERVATION_DOCUMENT_TYPES,
  ReservationDocumentType,
} from '../../../application/ports/reservation-document-storage.port';

const DOCUMENT_TYPES: ReservationDocumentType[] = [...RESERVATION_DOCUMENT_TYPES];

export class RecordReservationDocumentDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(DOCUMENT_TYPES)
  documentType!: ReservationDocumentType;

  @IsString()
  objectUrl!: string;

  /** Duración del video en segundos (opcional; solo se valida en VIDEO_360 si RESERVA_VIDEO_360_MIN_SEGUNDOS > 0). */
  @IsOptional()
  @IsInt()
  @Min(0)
  durationSeconds?: number;
}
