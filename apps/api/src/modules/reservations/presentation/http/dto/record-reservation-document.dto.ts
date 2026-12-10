import { IsIn, IsInt, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { ReservationDocumentType } from '../../../application/ports/reservation-document-storage.port';

const DOCUMENT_TYPES: ReservationDocumentType[] = [
  'PAYMENT_VOUCHER',
  'ID_DOCUMENT',
  'LICENSE',
  'PROOF_OF_ADDRESS',
  'DRIVER_LICENSE',
  'UTILITY_BILL',
  'LODGING_PROOF',
  'PASSPORT',
  'FOREIGNER_CARD',
  'RUC_SHEET',
  'ADDENDUM',
  'VIDEO_360',
  'SIGNED_ACCEPTANCE',
  'OTHER',
];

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
