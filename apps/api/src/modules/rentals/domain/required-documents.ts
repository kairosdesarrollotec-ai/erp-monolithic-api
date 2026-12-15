/**
 * BR-CON-004 (CONFIRMADO; Russbel 22-oct-2026): documentos requeridos para validar un alquiler segun la nacionalidad
 * y tipo de documento del cliente.
 *
 * - PERUANO:         DNI + licencia de conducir + recibo de servicio: agua, luz o gas.
 * - EXTRANJERO:      pasaporte + carne de extranjeria (CE) + licencia de conducir + constancia de hospedaje +
 *                    fecha de ingreso al pais (dato del cliente, no un archivo).
 * - PERSONA JURÍDICA (RUC): Ficha RUC o vigencia de poder + DNI del conductor + Licencia del conductor + Adenda.
 *
 * Decision del backend (resuelve la inconsistencia "comprobante de domicilio opcional en UI pero 422 en back"): el tercer
 * documento (recibo / constancia de hospedaje) es OBLIGATORIO. El front debe marcarlo como requerido; `requiredDocuments`
 * en la respuesta de Alquiler (y en la Consulta) es la fuente de verdad.
 */
export type RequiredDocumentCode =
  | 'DNI'
  | 'PASAPORTE'
  | 'CARNE_EXTRANJERIA'
  | 'LICENCIA_CONDUCIR'
  | 'RECIBO_AGUA_LUZ'
  | 'CONSTANCIA_HOSPEDAJE'
  | 'FECHA_INGRESO'
  | 'FICHA_RUC'
  | 'DNI_CONDUCTOR'
  | 'ADENDA';

export type RequiredDocumentKind = 'DOCUMENT' | 'DATA';
export type RequiredDocumentTipo = 'archivo' | 'dato';

export interface RequiredDocument {
  code: RequiredDocumentCode;
  label: string;
  /** DOCUMENT = el personal valida el documento (casilla); DATA = dato del cliente que debe existir. */
  kind: RequiredDocumentKind;
  /** H-X1 (10-dic-2026): clasificación explícita para Consulta y Paso 1 (`archivo` | `dato`). */
  tipo: RequiredDocumentTipo;
  /** H-X1 (10-dic-2026): false para documentos opcionales (p. ej. Carné de extranjería en clientes extranjeros). */
  requerido: boolean;
  /** A1 (15-dic-2026): lados requeridos para documentos de 2 caras (DNI, Licencia). */
  sides?: readonly ('FRONT' | 'BACK')[];
  /** A1 (15-dic-2026): códigos de subida directa en el catálogo unificado. */
  uploadTypes?: readonly string[];
  /** Campo de `documentDetails` (validate-documents) con el que se confirma. null para DATA. */
  field:
    | 'identityDocumentValid'
    | 'passportValid'
    | 'foreignerCardValid'
    | 'driverLicenseValid'
    | 'addressOrStayProofValid'
    | 'rucSheetValid'
    | 'driverIdentityValid'
    | 'addendumValid'
    | null;
}

export type CustomerNationality = 'PERUANO' | 'EXTRANJERO';

const PERUVIAN: readonly RequiredDocument[] = [
  {
    code: 'DNI',
    label: 'DNI (anverso y reverso)',
    kind: 'DOCUMENT',
    tipo: 'archivo',
    requerido: true,
    sides: ['FRONT', 'BACK'],
    uploadTypes: ['DNI_FRONT', 'DNI_BACK'],
    field: 'identityDocumentValid',
  },
  {
    code: 'LICENCIA_CONDUCIR',
    label: 'Licencia de conducir (anverso y reverso)',
    kind: 'DOCUMENT',
    tipo: 'archivo',
    requerido: true,
    sides: ['FRONT', 'BACK'],
    uploadTypes: ['LICENSE_FRONT', 'LICENSE_BACK'],
    field: 'driverLicenseValid',
  },
  {
    code: 'RECIBO_AGUA_LUZ',
    label: 'Recibo de servicio: agua, luz o gas',
    kind: 'DOCUMENT',
    tipo: 'archivo',
    requerido: true,
    uploadTypes: ['UTILITY_BILL'],
    field: 'addressOrStayProofValid',
  },
];

const FOREIGN: readonly RequiredDocument[] = [
  { code: 'PASAPORTE', label: 'Pasaporte', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['PASSPORT'], field: 'passportValid' },
  {
    code: 'LICENCIA_CONDUCIR',
    label: 'Licencia de conducir (anverso y reverso)',
    kind: 'DOCUMENT',
    tipo: 'archivo',
    requerido: true,
    sides: ['FRONT', 'BACK'],
    uploadTypes: ['LICENSE_FRONT', 'LICENSE_BACK'],
    field: 'driverLicenseValid',
  },
  { code: 'CONSTANCIA_HOSPEDAJE', label: 'Constancia de hospedaje', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['LODGING_PROOF'], field: 'addressOrStayProofValid' },
  { code: 'FECHA_INGRESO', label: 'Fecha de ingreso al país', kind: 'DATA', tipo: 'dato', requerido: true, field: null },
  { code: 'CARNE_EXTRANJERIA', label: 'Carné de extranjería (CE)', kind: 'DOCUMENT', tipo: 'archivo', requerido: false, uploadTypes: ['FOREIGNER_CARD'], field: 'foreignerCardValid' },
];

const LEGAL_ENTITY: readonly RequiredDocument[] = [
  { code: 'FICHA_RUC', label: 'Ficha RUC o vigencia de poder', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['RUC_SHEET'], field: 'rucSheetValid' },
  {
    code: 'DNI_CONDUCTOR',
    label: 'DNI del conductor (anverso y reverso)',
    kind: 'DOCUMENT',
    tipo: 'archivo',
    requerido: true,
    sides: ['FRONT', 'BACK'],
    uploadTypes: ['DRIVER_DNI_FRONT', 'DRIVER_DNI_BACK'],
    field: 'driverIdentityValid',
  },
  {
    code: 'LICENCIA_CONDUCIR',
    label: 'Licencia del conductor (anverso y reverso)',
    kind: 'DOCUMENT',
    tipo: 'archivo',
    requerido: true,
    sides: ['FRONT', 'BACK'],
    uploadTypes: ['LICENSE_FRONT', 'LICENSE_BACK'],
    field: 'driverLicenseValid',
  },
  { code: 'ADENDA', label: 'Adenda de persona jurídica', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['ADDENDUM'], field: 'addendumValid' },
];

/**
 * Nacionalidad efectiva: la persistida en el cliente; si es un cliente antiguo sin dato se deduce del tipo de documento
 * (DNI/RUC -> peruano; cualquier otro -> extranjero).
 */
export function resolveNationality(
  nationality: CustomerNationality | null | undefined,
  documentType: string | null | undefined,
): CustomerNationality {
  if (nationality) return nationality;
  const type = (documentType ?? '').toUpperCase();
  return type === 'DNI' || type === 'RUC' || type === '' ? 'PERUANO' : 'EXTRANJERO';
}

export function requiredDocumentsFor(
  nationality: CustomerNationality,
  documentType?: string | null,
): readonly RequiredDocument[] {
  if ((documentType ?? '').toUpperCase() === 'RUC') {
    return LEGAL_ENTITY;
  }
  return nationality === 'PERUANO' ? PERUVIAN : FOREIGN;
}

export interface DocumentDetailsInput {
  identityDocumentValid?: boolean;
  passportValid?: boolean;
  foreignerCardValid?: boolean;
  driverLicenseValid?: boolean;
  addressOrStayProofValid?: boolean;
  rucSheetValid?: boolean;
  driverIdentityValid?: boolean;
  addendumValid?: boolean;
}

/** Documentos requeridos que NO estan validados / disponibles. Vacio = completo. */
export function missingRequiredDocuments(
  nationality: CustomerNationality,
  details: DocumentDetailsInput,
  customer: { countryEntryDate?: Date | null; documentType?: string | null },
): RequiredDocument[] {
  if ((customer.documentType ?? '').toUpperCase() === 'RUC') {
    return LEGAL_ENTITY.filter((doc) => details[doc.field as keyof DocumentDetailsInput] !== true);
  }
  const identityEither = details.passportValid === true || details.foreignerCardValid === true;
  return requiredDocumentsFor(nationality, customer.documentType).filter((doc) => {
    if (!doc.requerido) return false;
    if (doc.kind === 'DATA') return !customer.countryEntryDate;
    if (doc.code === 'PASAPORTE') return !identityEither;
    return details[doc.field as keyof DocumentDetailsInput] !== true;
  });
}
