/**
 * TDD-03-alquiler.md seccion 9.1 y BR-ALQ-003 / BR-ALQ-004.
 * Resultados posibles de la matriz de evaluacion notarial.
 */
export type NotaryResult =
  | 'MANDATORY'
  | 'NOTARY_STANDARD'
  | 'DOUBLE_DEPOSIT'
  | 'THIRD_PATH_ELIGIBLE'
  | 'MANUAL_REVIEW';

/** T2 (1-dic-2026): modalidad de verificacion de identidad en paso 3. */
export const IDENTITY_MODES = ['NOTARY', 'RENIEC'] as const;
export type IdentityMode = (typeof IDENTITY_MODES)[number];

/** T2 (1-dic-2026): resultado del registro de verificacion RENIEC sin notaria. */
export const RENIEC_RESULTS = ['FAVORABLE', 'APP_FALLO_CON_ANTECEDENTES', 'OBSERVADO'] as const;
export type ReniecResult = (typeof RENIEC_RESULTS)[number];
