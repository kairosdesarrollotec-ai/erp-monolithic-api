import { IsIn, IsInt, IsUUID, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ReservationDocumentContentType, ReservationDocumentType } from '../../../application/ports/reservation-document-storage.port';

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

const CONTENT_TYPES: ReservationDocumentContentType[] = [
  'image/jpeg',
  'image/webp',
  'image/png',
  'application/pdf',
  'video/mp4',
  'video/webm',
];

export class RequestReservationDocumentUploadSessionDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(DOCUMENT_TYPES)
  documentType!: ReservationDocumentType;

  @IsIn(CONTENT_TYPES)
  contentType!: ReservationDocumentContentType;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  contentLength!: number;
}
