/**
 * F6 (pruebas Chrome 07-dic): documentos del cliente que la reserva exige antes de marcar
 * "documentos completos" (RES-P10). Mismo criterio que el expediente de alquiler
 * (`rentals/domain/required-documents.ts`) y los mismos tipos de archivo:
 * - Peruano: DNI (ID_DOCUMENT), licencia de conducir (LICENSE) y recibo de agua o luz (PROOF_OF_ADDRESS).
 * - Extranjero: pasaporte o carne de extranjeria (ID_DOCUMENT), licencia (LICENSE) y constancia de
 *   hospedaje (PROOF_OF_ADDRESS).
 * - Persona jurídica (documento RUC, N15 ronda 3): Ficha RUC o vigencia de poder (RUC_SHEET), DNI del conductor
 *   (ID_DOCUMENT), licencia del conductor (LICENSE) y adenda de persona jurídica (ADDENDUM); mismo set que pide la
 *   Consulta y el alquiler (`rentals/domain/required-documents.ts`).
 * Sin nacionalidad registrada se aplica el set de peruano.
 */
export type ReservationCustomerDocumentType = 'ID_DOCUMENT' | 'LICENSE' | 'PROOF_OF_ADDRESS' | 'RUC_SHEET' | 'ADDENDUM';

export interface RequiredReservationDocument {
  type: ReservationCustomerDocumentType;
  label: string;
}

export function requiredReservationDocuments(
  nationality: string | null | undefined,
  customerDocumentType?: string | null,
): RequiredReservationDocument[] {
  if ((customerDocumentType ?? '').toUpperCase() === 'RUC') {
    return [
      { type: 'RUC_SHEET', label: 'ficha RUC o vigencia de poder' },
      { type: 'ID_DOCUMENT', label: 'DNI del conductor' },
      { type: 'LICENSE', label: 'licencia del conductor' },
      { type: 'ADDENDUM', label: 'adenda de persona jurídica' },
    ];
  }
  const foreign = nationality === 'EXTRANJERO';
  return [
    { type: 'ID_DOCUMENT', label: foreign ? 'pasaporte o carné de extranjería' : 'DNI' },
    { type: 'LICENSE', label: 'licencia de conducir' },
    { type: 'PROOF_OF_ADDRESS', label: foreign ? 'constancia de hospedaje' : 'recibo de agua o luz' },
  ];
}

/**
 * El front sube tipos granulares (BR-RES-009: pasaporte, carne de extranjeria, recibo, constancia de hospedaje...);
 * cada uno cuenta para su requisito. Los tipos del expediente de alquiler (ID_DOCUMENT, LICENSE, PROOF_OF_ADDRESS)
 * siguen siendo validos.
 */
const REQUIREMENT_BY_UPLOADED_TYPE: Readonly<Record<string, ReservationCustomerDocumentType>> = {
  ID_DOCUMENT: 'ID_DOCUMENT',
  PASSPORT: 'ID_DOCUMENT',
  FOREIGNER_CARD: 'ID_DOCUMENT',
  LICENSE: 'LICENSE',
  DRIVER_LICENSE: 'LICENSE',
  PROOF_OF_ADDRESS: 'PROOF_OF_ADDRESS',
  UTILITY_BILL: 'PROOF_OF_ADDRESS',
  LODGING_PROOF: 'PROOF_OF_ADDRESS',
  RUC_SHEET: 'RUC_SHEET',
  ADDENDUM: 'ADDENDUM',
};

export function missingReservationDocuments(
  nationality: string | null | undefined,
  uploadedTypes: Iterable<string>,
  customerDocumentType?: string | null,
): RequiredReservationDocument[] {
  const uploaded = new Set<string>();
  for (const t of uploadedTypes) {
    const requirement = REQUIREMENT_BY_UPLOADED_TYPE[t];
    if (requirement) uploaded.add(requirement);
  }
  return requiredReservationDocuments(nationality, customerDocumentType).filter((doc) => !uploaded.has(doc.type));
}
