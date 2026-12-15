/**
 * Catálogo único compartido de documentos del cliente para Consulta, Reserva y Alquiler Paso 1 (A1 / H1).
 *
 * - Peruano: 5 archivos obligatorios (DNI anverso, DNI reverso, Licencia anverso, Licencia reverso,
 *   Recibo de servicio: agua, luz o gas).
 * - Extranjero: Pasaporte, Licencia anverso, Licencia reverso, Constancia de hospedaje (+ Fecha de ingreso
 *   como dato de ficha y Carné de extranjería opcional).
 * - Persona jurídica (RUC): Ficha RUC o vigencia de poder, DNI del conductor anverso, DNI del conductor
 *   reverso, Licencia del conductor anverso, Licencia del conductor reverso, Adenda de persona jurídica.
 *
 * Compatibilidad hacia atrás (sin migración destructiva):
 * - Los registros antiguos con un único archivo `ID_DOCUMENT` cubren tanto anverso como reverso del DNI
 *   (o Pasaporte en extranjero).
 * - `LICENSE` / `DRIVER_LICENSE` cubren tanto anverso como reverso de la licencia.
 * - `PROOF_OF_ADDRESS` cubre `UTILITY_BILL` y `LODGING_PROOF`.
 */

export const CUSTOMER_DOCUMENT_UPLOAD_TYPES = [
  // Nuevos códigos unificados anverso / reverso
  'DNI_FRONT',
  'DNI_BACK',
  'LICENSE_FRONT',
  'LICENSE_BACK',
  'DRIVER_DNI_FRONT',
  'DRIVER_DNI_BACK',
  // Códigos granulares de archivo único
  'UTILITY_BILL',
  'LODGING_PROOF',
  'PASSPORT',
  'FOREIGNER_CARD',
  'RUC_SHEET',
  'ADDENDUM',
  // Códigos legados (compatibilidad hacia atrás)
  'ID_DOCUMENT',
  'LICENSE',
  'DRIVER_LICENSE',
  'PROOF_OF_ADDRESS',
] as const;

export type CustomerDocumentUploadType = (typeof CUSTOMER_DOCUMENT_UPLOAD_TYPES)[number];

export type CustomerDocumentSlotCode =
  | 'DNI_FRONT'
  | 'DNI_BACK'
  | 'LICENSE_FRONT'
  | 'LICENSE_BACK'
  | 'UTILITY_BILL'
  | 'PASSPORT'
  | 'FOREIGNER_CARD'
  | 'LODGING_PROOF'
  | 'RUC_SHEET'
  | 'DRIVER_DNI_FRONT'
  | 'DRIVER_DNI_BACK'
  | 'ADDENDUM';

export interface CustomerDocumentSlot {
  /** Código de subida directa del casillero (fija exactamente el `documentType` al subir). */
  code: CustomerDocumentSlotCode;
  /** Etiqueta legible en español. */
  label: string;
  /** Si es obligatorio para completar los documentos del cliente. */
  required: boolean;
  /** Códigos aceptados en BD (`reservation_documents` / `rental_documents`) que satisfacen este casillero. */
  satisfiedBy: readonly CustomerDocumentUploadType[];
}

const CUSTOMER_DOCUMENT_UPLOAD_SET = new Set<string>(CUSTOMER_DOCUMENT_UPLOAD_TYPES);

/** True si el `documentType` corresponde a un documento del cliente reutilizable entre Reserva y Alquiler. */
export function isCustomerDocumentType(documentType: string): boolean {
  return CUSTOMER_DOCUMENT_UPLOAD_SET.has(documentType);
}

const PERUVIAN_SLOTS: readonly CustomerDocumentSlot[] = [
  {
    code: 'DNI_FRONT',
    label: 'DNI (anverso)',
    required: true,
    satisfiedBy: ['DNI_FRONT', 'ID_DOCUMENT'],
  },
  {
    code: 'DNI_BACK',
    label: 'DNI (reverso)',
    required: true,
    satisfiedBy: ['DNI_BACK', 'ID_DOCUMENT'],
  },
  {
    code: 'LICENSE_FRONT',
    label: 'Licencia de conducir (anverso)',
    required: true,
    satisfiedBy: ['LICENSE_FRONT', 'LICENSE', 'DRIVER_LICENSE'],
  },
  {
    code: 'LICENSE_BACK',
    label: 'Licencia de conducir (reverso)',
    required: true,
    satisfiedBy: ['LICENSE_BACK', 'LICENSE', 'DRIVER_LICENSE'],
  },
  {
    code: 'UTILITY_BILL',
    label: 'Recibo de servicio (agua, luz o gas)',
    required: true,
    satisfiedBy: ['UTILITY_BILL', 'PROOF_OF_ADDRESS'],
  },
];

const FOREIGN_SLOTS: readonly CustomerDocumentSlot[] = [
  {
    code: 'PASSPORT',
    label: 'Pasaporte',
    required: true,
    satisfiedBy: ['PASSPORT', 'ID_DOCUMENT', 'FOREIGNER_CARD'],
  },
  {
    code: 'LICENSE_FRONT',
    label: 'Licencia de conducir (anverso)',
    required: true,
    satisfiedBy: ['LICENSE_FRONT', 'LICENSE', 'DRIVER_LICENSE'],
  },
  {
    code: 'LICENSE_BACK',
    label: 'Licencia de conducir (reverso)',
    required: true,
    satisfiedBy: ['LICENSE_BACK', 'LICENSE', 'DRIVER_LICENSE'],
  },
  {
    code: 'LODGING_PROOF',
    label: 'Constancia de hospedaje',
    required: true,
    satisfiedBy: ['LODGING_PROOF', 'PROOF_OF_ADDRESS'],
  },
  {
    code: 'FOREIGNER_CARD',
    label: 'Carné de extranjería (CE)',
    required: false,
    satisfiedBy: ['FOREIGNER_CARD'],
  },
];

const LEGAL_ENTITY_SLOTS: readonly CustomerDocumentSlot[] = [
  {
    code: 'RUC_SHEET',
    label: 'Ficha RUC o vigencia de poder',
    required: true,
    satisfiedBy: ['RUC_SHEET'],
  },
  {
    code: 'DRIVER_DNI_FRONT',
    label: 'DNI del conductor (anverso)',
    required: true,
    satisfiedBy: ['DRIVER_DNI_FRONT', 'DNI_FRONT', 'ID_DOCUMENT'],
  },
  {
    code: 'DRIVER_DNI_BACK',
    label: 'DNI del conductor (reverso)',
    required: true,
    satisfiedBy: ['DRIVER_DNI_BACK', 'DNI_BACK', 'ID_DOCUMENT'],
  },
  {
    code: 'LICENSE_FRONT',
    label: 'Licencia del conductor (anverso)',
    required: true,
    satisfiedBy: ['LICENSE_FRONT', 'LICENSE', 'DRIVER_LICENSE'],
  },
  {
    code: 'LICENSE_BACK',
    label: 'Licencia del conductor (reverso)',
    required: true,
    satisfiedBy: ['LICENSE_BACK', 'LICENSE', 'DRIVER_LICENSE'],
  },
  {
    code: 'ADDENDUM',
    label: 'Adenda de persona jurídica',
    required: true,
    satisfiedBy: ['ADDENDUM'],
  },
];

/** Catálogo unificado de casilleros de archivo según nacionalidad y tipo de documento del cliente. */
export function customerDocumentSlotsFor(
  nationality: string | null | undefined,
  customerDocumentType?: string | null,
): readonly CustomerDocumentSlot[] {
  if ((customerDocumentType ?? '').toUpperCase() === 'RUC') {
    return LEGAL_ENTITY_SLOTS;
  }
  return nationality === 'EXTRANJERO' ? FOREIGN_SLOTS : PERUVIAN_SLOTS;
}

/** Casilleros obligatorios faltantes dado el conjunto de `documentType` ya subidos. */
export function missingCustomerDocumentSlots(
  nationality: string | null | undefined,
  uploadedTypes: Iterable<string>,
  customerDocumentType?: string | null,
): CustomerDocumentSlot[] {
  const uploaded = new Set<string>(uploadedTypes);
  return customerDocumentSlotsFor(nationality, customerDocumentType).filter(
    (slot) => slot.required && !slot.satisfiedBy.some((accepted) => uploaded.has(accepted)),
  );
}

/** Busca la URL más reciente en `urlByDocumentType` para un casillero dado (soporta alias legados). */
export function resolveUrlForDocumentSlot(
  slot: Pick<CustomerDocumentSlot, 'satisfiedBy'>,
  urlByDocumentType: ReadonlyMap<string, string>,
): string | null {
  for (const type of slot.satisfiedBy) {
    const url = urlByDocumentType.get(type);
    if (url) return url;
  }
  return null;
}
