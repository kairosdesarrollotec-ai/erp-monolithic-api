import { CUSTOMER_DOCUMENT_UPLOAD_TYPES, type CustomerDocumentUploadType } from '../../../../common/domain/customer-document-catalog';

export type RentalDocumentContentType =
  | 'image/jpeg'
  | 'image/webp'
  | 'image/png'
  | 'application/pdf';

export type RentalDocumentType =
  | CustomerDocumentUploadType
  | 'BANK_STATEMENT'
  /** Decision 8 (22-oct-2026): comprobante del cobro de la garantia (voucherDocumentId de formalize-contract). */
  | 'PAYMENT_VOUCHER'
  /** Tercera via (BR-ALQ-004, DAT-ALQ-008): documento de responsabilidad firmado en vez de notaria. */
  | 'RESPONSIBILITY_DOCUMENT'
  | 'OTHER';

export const RENTAL_DOCUMENT_TYPES: readonly RentalDocumentType[] = [
  ...CUSTOMER_DOCUMENT_UPLOAD_TYPES,
  'BANK_STATEMENT',
  'PAYMENT_VOUCHER',
  'RESPONSIBILITY_DOCUMENT',
  'OTHER',
];

export abstract class RentalDocumentStoragePort {
  abstract generateSignedUploadUrl(params: {
    companyId: string;
    rentalId: string;
    documentType: RentalDocumentType;
    contentType: RentalDocumentContentType;
  }): Promise<{ uploadUrl: string; objectUrl: string }>;
}
