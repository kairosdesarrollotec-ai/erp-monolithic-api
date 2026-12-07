/**
 * F6 (pruebas Chrome 07-dic): documentos del cliente que la reserva exige antes de marcar
 * "documentos completos" (RES-P10). Mismo criterio que el expediente de alquiler
 * (`rentals/domain/required-documents.ts`) y los mismos tipos de archivo:
 * - Peruano: DNI (ID_DOCUMENT), licencia de conducir (LICENSE) y recibo de agua o luz (PROOF_OF_ADDRESS).
 * - Extranjero: pasaporte o carne de extranjeria (ID_DOCUMENT), licencia (LICENSE) y constancia de
 *   hospedaje (PROOF_OF_ADDRESS).
 * Sin nacionalidad registrada se aplica el set de peruano.
 */
export type ReservationCustomerDocumentType = 'ID_DOCUMENT' | 'LICENSE' | 'PROOF_OF_ADDRESS';

export interface RequiredReservationDocument {
  type: ReservationCustomerDocumentType;
  label: string;
}

export function requiredReservationDocuments(nationality: string | null | undefined): RequiredReservationDocument[] {
  const foreign = nationality === 'EXTRANJERO';
  return [
    { type: 'ID_DOCUMENT', label: foreign ? 'pasaporte o carné de extranjería' : 'DNI' },
    { type: 'LICENSE', label: 'licencia de conducir' },
    { type: 'PROOF_OF_ADDRESS', label: foreign ? 'constancia de hospedaje' : 'recibo de agua o luz' },
  ];
}

export function missingReservationDocuments(
  nationality: string | null | undefined,
  uploadedTypes: Iterable<string>,
): RequiredReservationDocument[] {
  const uploaded = new Set(uploadedTypes);
  return requiredReservationDocuments(nationality).filter((doc) => !uploaded.has(doc.type));
}
