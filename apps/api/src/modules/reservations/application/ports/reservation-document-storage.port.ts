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
  /** 16-dic-2026: contrato de reserva impreso, firmado por el cliente y devuelto. */
  | 'RESERVATION_CONTRACT'
  /** 16-dic-2026: politicas de reserva leidas y firmadas por el cliente. */
  | 'RESERVATION_POLICIES_SIGNED'
  /** 16-dic-2026 (remota): captura que confirma que el cliente recibio y vio el video del vehiculo. */
  | 'VIDEO_SENT_CONFIRMATION'
  | 'OTHER';

export const RESERVATION_DOCUMENT_TYPES: readonly ReservationDocumentType[] = [
  'PAYMENT_VOUCHER',
  ...CUSTOMER_DOCUMENT_UPLOAD_TYPES,
  'VIDEO_360',
  'SIGNED_ACCEPTANCE',
  'RESERVATION_CONTRACT',
  'RESERVATION_POLICIES_SIGNED',
  'VIDEO_SENT_CONFIRMATION',
  'OTHER',
];

export abstract class ReservationDocumentStoragePort {
  abstract generateSignedUploadUrl(params: {
    companyId: string;
    reservationId: string;
    documentType: ReservationDocumentType;
    contentType: ReservationDocumentContentType;
  }): Promise<{ uploadUrl: string; objectUrl: string }>;

  /** Enlace firmado temporal (lectura) para abrir un documento ya subido. */
  abstract signReadUrl(objectUrl: string): Promise<string>;
}
