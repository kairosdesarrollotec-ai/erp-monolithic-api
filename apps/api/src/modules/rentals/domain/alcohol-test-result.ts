import type { RentalStatus } from './rental-status';
import {
  CHECKLIST_EXCLUDED_ZONES,
  isChecklistExcludedZone,
} from '../../../common/domain/checklist-evidence';

/**
 * TDD-03-alquiler.md seccion 8.2 y BR-ALQ-005.
 * Prueba de alcolímetro de tolerancia cero (0.00 g/l).
 */
export type AlcoholTestResult = 'FAVORABLE' | 'DESFAVORABLE' | 'RECHAZADO';

/** ENTREGA-02 (Respuestas 2026-10-20 #10): zona fija de la foto de la prueba de alcolimetro. */
export const RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE = 'ALCOHOL_TEST';

/** T3 (27-nov-2026): zona para adjunto de consulta al MTC en paso 2. */
export const RENTAL_MTC_EVIDENCE_ZONE = 'MTC';

/** T1 (1-dic-2026): hoja del biométrico entregada por notaría (paso 3, modalidad NOTARY). */
export const RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE = 'BIOMETRIC_SHEET';

/** T1 (1-dic-2026): constancia de verificación RENIEC sin notaría (paso 3, modalidad RENIEC). */
export const RENTAL_RENIEC_RECORD_EVIDENCE_ZONE = 'RENIEC_RECORD';

export const STEP2_EVIDENCE_ZONES = [RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE, RENTAL_MTC_EVIDENCE_ZONE] as const;

export const STEP3_EVIDENCE_ZONES = [
  RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE,
  RENTAL_RENIEC_RECORD_EVIDENCE_ZONE,
] as const;

/** Zonas de evidencia ajenas al checklist de entrega (paso 4): no cuentan para las 35 fotos ni el tope de 3 videos (A1: incluye FUEL_LEVEL y ODOMETER). */
export const NON_CHECKLIST_EVIDENCE_ZONES = CHECKLIST_EXCLUDED_ZONES;

/** Tipos MIME admitidos para los adjuntos del paso 3 (PDF o imagen, nunca video). */
export const STEP3_EVIDENCE_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export function isStep2EvidenceZone(zone: string): boolean {
  return zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE || zone === RENTAL_MTC_EVIDENCE_ZONE;
}

export function isStep3EvidenceZone(zone: string): boolean {
  return zone === RENTAL_BIOMETRIC_SHEET_EVIDENCE_ZONE || zone === RENTAL_RENIEC_RECORD_EVIDENCE_ZONE;
}

export function isNonChecklistEvidenceZone(zone: string): boolean {
  return isChecklistExcludedZone(zone);
}

/**
 * Estados del alquiler en los que se permite subir, registrar o borrar evidencia según su zona:
 * - Paso 2 (ALCOHOL_TEST, MTC): VALIDATION.
 * - Paso 3 (BIOMETRIC_SHEET, RENIEC_RECORD): NOTARY_EVALUATION y CONTRACTING (re-guardado T9).
 * - Checklist de entrega (resto de zonas): PENDING_DELIVERY.
 */
export function allowedEvidenceStatusesForZone(zone: string): readonly RentalStatus[] {
  if (isStep2EvidenceZone(zone)) {
    return ['VALIDATION'];
  }
  if (isStep3EvidenceZone(zone)) {
    return ['NOTARY_EVALUATION', 'CONTRACTING'];
  }
  return ['PENDING_DELIVERY'];
}

/** DESFAVORABLE y RECHAZADO (= desfavorable) exigen la foto de la prueba. */
export function alcoholTestRequiresPhoto(result: AlcoholTestResult): boolean {
  return result === 'DESFAVORABLE' || result === 'RECHAZADO';
}

export function isAlcoholTestPassing(result: AlcoholTestResult): boolean {
  return result === 'FAVORABLE';
}
