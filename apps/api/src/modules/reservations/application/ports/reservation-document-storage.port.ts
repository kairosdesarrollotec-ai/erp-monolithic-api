import { CUSTOMER_DOCUMENT_UPLOAD_TYPES, type CustomerDocumentUploadType } from '../../../../common/domain/customer-document-catalog';

export type ReservationDocumentContentType =
  | 'image/jpeg'
  | 'image/webp'
  | 'image/png'
  | 'application/pdf'
  | 'video/mp4'
  | 'video/webm';

export type ReservationDocumentType =
  | CustomerDocumentUploadType
  | 'PAYMENT_VOUCHER'
  | 'VIDEO_360'
  | 'SIGNED_ACCEPTANCE'
  | 'OTHER';

export const RESERVATION_DOCUMENT_TYPES: readonly ReservationDocumentType[] = [
  'PAYMENT_VOUCHER',
  ...CUSTOMER_DOCUMENT_UPLOAD_TYPES,
  'VIDEO_360',
  'SIGNED_ACCEPTANCE',
  'OTHER',
];

export abstract class ReservationDocumentStoragePort {
  abstract generateSignedUploadUrl(params: {
    companyId: string;
    reservationId: string;
    documentType: ReservationDocumentType;
    contentType: ReservationDocumentContentType;
  }): Promise<{ uploadUrl: string; objectUrl: string }>;
}
