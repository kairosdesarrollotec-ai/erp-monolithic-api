/** BDD-CON-001.md DAT-CON-002 - obligatoria, siempre. */
export type InquiryNationality = 'PERUANO' | 'EXTRANJERO';

export const INQUIRY_NATIONALITIES: readonly InquiryNationality[] = ['PERUANO', 'EXTRANJERO'];

/**
 * BR-CON-004 (CONFIRMADO): la nacionalidad determina el TERCER requisito
 * documental - peruano -> recibo de agua/luz; extranjero -> constancia de
 * hospedaje (SC-CON-001.02/.03). Se DERIVA de la nacionalidad persistida,
 * nunca se captura por separado (no puede contradecirla).
 *
 * TDD-CON-001.md 23.1 caso obligatorio "cliente extranjero recibiendo el
 * set de requisitos correcto".
 */
export type ThirdRequiredDocument = 'RECIBO_AGUA_O_LUZ' | 'CONSTANCIA_HOSPEDAJE';

export function thirdRequiredDocument(nationality: InquiryNationality): ThirdRequiredDocument {
  return nationality === 'PERUANO' ? 'RECIBO_AGUA_O_LUZ' : 'CONSTANCIA_HOSPEDAJE';
}

/** Documentos que Consulta informa al cliente (BR-CON-004; BDD-ALQ-001 ALQ-P01; O-54). */
export type RequiredDocumentCode =
  | 'DNI'
  | 'PASAPORTE_O_CE'
  | 'LICENCIA_CONDUCIR'
  | 'FICHA_RUC'
  | 'DNI_CONDUCTOR'
  | 'ADENDA'
  | ThirdRequiredDocument;

export interface RequiredDocument {
  code: RequiredDocumentCode;
  label: string;
}

const REQUIRED_DOCUMENT_LABELS: Record<RequiredDocumentCode, string> = {
  DNI: 'DNI',
  PASAPORTE_O_CE: 'Pasaporte o carné de extranjería',
  LICENCIA_CONDUCIR: 'Licencia de conducir',
  RECIBO_AGUA_O_LUZ: 'Recibo de servicio: agua, luz o gas',
  CONSTANCIA_HOSPEDAJE: 'Constancia de hospedaje',
  FICHA_RUC: 'Ficha RUC o vigencia de poder',
  DNI_CONDUCTOR: 'DNI del conductor',
  ADENDA: 'Adenda de persona jurídica',
};

const LEGAL_ENTITY_DOCUMENTS: readonly RequiredDocument[] = [
  { code: 'FICHA_RUC', label: REQUIRED_DOCUMENT_LABELS.FICHA_RUC },
  { code: 'DNI_CONDUCTOR', label: REQUIRED_DOCUMENT_LABELS.DNI_CONDUCTOR },
  { code: 'LICENCIA_CONDUCIR', label: REQUIRED_DOCUMENT_LABELS.LICENCIA_CONDUCIR },
  { code: 'ADENDA', label: REQUIRED_DOCUMENT_LABELS.ADENDA },
];

/**
 * CON-P06 / OP-CON-003 (hallazgo CON P-03, O-54) - documentos que Consulta INFORMA al
 * cliente segun su nacionalidad y tipo de documento (solo informativo: Consulta no recibe
 * documentos, Ficha AS-IS).
 */
export function requiredDocumentsFor(
  nationality: InquiryNationality | null,
  documentType?: string | null,
): RequiredDocument[] {
  if ((documentType ?? '').toUpperCase() === 'RUC') {
    return [...LEGAL_ENTITY_DOCUMENTS];
  }
  if (!nationality) return [];
  const identity: RequiredDocumentCode = nationality === 'PERUANO' ? 'DNI' : 'PASAPORTE_O_CE';
  const codes: RequiredDocumentCode[] = [identity, 'LICENCIA_CONDUCIR', thirdRequiredDocument(nationality)];
  return codes.map((code) => ({ code, label: REQUIRED_DOCUMENT_LABELS[code] }));
}
