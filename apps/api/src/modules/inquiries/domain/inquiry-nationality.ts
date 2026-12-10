import {
  requiredDocumentsFor as sharedRequiredDocumentsFor,
  type RequiredDocument as SharedRequiredDocument,
  type RequiredDocumentCode as SharedRequiredDocumentCode,
  type RequiredDocumentKind,
  type RequiredDocumentTipo,
} from '../../rentals/domain/required-documents';

/** BDD-CON-001.md DAT-CON-002 - obligatoria, siempre. */
export type InquiryNationality = 'PERUANO' | 'EXTRANJERO';

export const INQUIRY_NATIONALITIES: readonly InquiryNationality[] = ['PERUANO', 'EXTRANJERO'];

/**
 * BR-CON-004 (CONFIRMADO): la nacionalidad determina el TERCER requisito
 * documental - peruano -> recibo de agua/luz; extranjero -> constancia de
 * hospedaje (SC-CON-001.02/.03). Se DERIVA de la nacionalidad persistida,
 * nunca se captura por separado (no puede contradecirla).
 */
export type ThirdRequiredDocument = 'RECIBO_AGUA_LUZ' | 'RECIBO_AGUA_O_LUZ' | 'CONSTANCIA_HOSPEDAJE';

export function thirdRequiredDocument(nationality: InquiryNationality): 'RECIBO_AGUA_O_LUZ' | 'CONSTANCIA_HOSPEDAJE' {
  return nationality === 'PERUANO' ? 'RECIBO_AGUA_O_LUZ' : 'CONSTANCIA_HOSPEDAJE';
}

/** H-X1 (10-dic-2026): fuente única compartida con Paso 1 de Alquiler (`rentals/domain/required-documents.ts`). */
export type RequiredDocumentCode = SharedRequiredDocumentCode | 'PASAPORTE_O_CE' | 'RECIBO_AGUA_O_LUZ';

export interface RequiredDocument {
  code: RequiredDocumentCode;
  label: string;
  kind: RequiredDocumentKind;
  tipo: RequiredDocumentTipo;
  requerido: boolean;
  field: SharedRequiredDocument['field'];
}

/**
 * CON-P06 / OP-CON-003 / H-X1 (10-dic-2026): documentos requeridos según nacionalidad y tipo de documento.
 * Delega directamente a la fuente única `rentals/domain/required-documents.ts` para garantizar paridad exacta
 * entre Consulta y el Paso 1 del alquiler.
 */
export function requiredDocumentsFor(
  nationality: InquiryNationality | null,
  documentType?: string | null,
): RequiredDocument[] {
  if ((documentType ?? '').toUpperCase() === 'RUC') {
    return sharedRequiredDocumentsFor('PERUANO', 'RUC').map((doc) => ({ ...doc }));
  }
  if (!nationality) return [];
  return sharedRequiredDocumentsFor(nationality, documentType).map((doc) => ({ ...doc }));
}
