import { IdentityMode, NotaryResult } from '../../domain/notary-result';

export const PROHIBITED_NOTARY_EXEMPTION_MODELS = [
  'HILUX',
  'COLORADO',
  'VERNA',
  'YARIS',
] as const;

export interface EvaluateNotaryInput {
  vehicleModel: string;
  /** Alquileres previos CERRADOS del cliente con la empresa (calculado en servidor). "Cliente antiguo" = MAS de 2. */
  previousRentalsCount: number;
  /** Verificación biométrica/facial favorable (RENIEC o notaría). */
  biometricVerified: boolean;
  /** Marca de Flota (solo Gerencia): vehículo "de menor costo relativo" elegible para la tercera vía. */
  thirdPathEligible: boolean;
  scoreRiskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  /** Bloque F3 (15-dic-2026): modalidad elegida en el paso 3 (NOTARY | RENIEC). */
  identityMode?: IdentityMode;
  /** Bloque F3 (15-dic-2026): si la notaría atiende en la fecha/hora solicitada (America/Lima). Por defecto true. */
  notaryOpen?: boolean;
  /** Motivo legible cuando la notaría está cerrada (refrigerio, domingo, feriado, fuera de horario). */
  notaryClosedReason?: string | null;
  /** Próxima ventana disponible formateada en hora de Lima cuando la notaría está cerrada. */
  nextAvailableSlotLabel?: string | null;
}

export interface NotaryEvaluationOutput {
  result: NotaryResult;
  policyVersion: number;
  reason: string;
  requiresApproval: boolean;
  approverRole?: string;
  /** Tercera vía o doble garantía sin notaría: exige documento de responsabilidad firmado (DAT-ALQ-008). */
  requiresResponsibilityDocument?: boolean;
  /** Motivo estructurado cuando aplica la salida fuera de horario de notaría. */
  scheduleReasonCode?: 'HORARIO_NOTARIA_NO_COINCIDE' | null;
}

/**
 * v3 (15-dic-2026 · Bloque F): garantía doble ÚNICAMENTE cuando el horario del cliente no coincide con el horario
 * de la notaría (vehículo no prohibido, bajo autorización exclusiva de Gerencia + RENIEC + documento de responsabilidad).
 * «Cliente nuevo» y «vehículo no de menor costo» dentro de horario ya NO activan DOUBLE_DEPOSIT: pasan a NOTARY_STANDARD.
 */
export const NOTARY_POLICY_VERSION = 3;

/** BR-ALQ-004: cliente antiguo = MAS de 2 alquileres previos con la empresa. */
export const OLD_CUSTOMER_MIN_PREVIOUS_RENTALS = 3;

export function isProhibitedNotaryExemptionModel(vehicleModel: string): boolean {
  const normalizedModel = (vehicleModel || '').trim().toUpperCase();
  return PROHIBITED_NOTARY_EXEMPTION_MODELS.some((m) => normalizedModel.includes(m));
}

/**
 * BR-ALQ-003, BR-ALQ-004 y Bloque F (15-dic-2026) — Matriz de Decisión Notarial con Horario de Notaría:
 *
 * 1. Vehículo prohibido (Hilux, Colorado, Verna, Yaris):
 *    -> siempre MANDATORY (garantía estándar, NUNCA doble). Si cae fuera de horario, informa próxima ventana.
 * 2. Tercera vía (independiente del horario cuando se solicita sin notaría / RENIEC):
 *    cliente antiguo (>2) + biométrico RENIEC favorable + vehículo de menor costo (riesgo != HIGH)
 *    -> THIRD_PATH_ELIGIBLE (sin notaría, garantía estándar x1, documento de responsabilidad, aprobación de Gerencia).
 * 3. Vehículo no prohibido DENTRO del horario de notaría:
 *    -> NOTARY_STANDARD (notaría con garantía estándar x1). Cliente nuevo ya NO implica doble depósito.
 *    (Si cliente antiguo en modalidad RENIEC sin biométrico favorable -> MANUAL_REVIEW de Gerencia.)
 * 4. Vehículo no prohibido FUERA del horario de notaría:
 *    -> Si cliente antiguo en RENIEC sin biométrico favorable -> MANUAL_REVIEW de Gerencia.
 *    -> En los demás casos (sin tercera vía): DOUBLE_DEPOSIT (sin notaría bajo consulta, 2x garantía estándar,
 *       requiresApproval: true -> solo se concreta con autorización de Gerencia + RENIEC + documento de responsabilidad),
 *       con scheduleReasonCode = 'HORARIO_NOTARIA_NO_COINCIDE' y opción de reprogramar a la próxima ventana.
 */
export function evaluateNotaryMatrix(input: EvaluateNotaryInput): NotaryEvaluationOutput {
  const notaryOpen = input.notaryOpen ?? true;
  const closedDetail = input.notaryClosedReason ? ` (${input.notaryClosedReason})` : '';
  const nextSlotSuffix = input.nextAvailableSlotLabel
    ? ` Próxima ventana disponible: ${input.nextAvailableSlotLabel}.`
    : '';

  // 1. Regla dura: los 4 vehículos de alto riesgo siempre exigen notaría y nunca admiten doble garantía.
  if (isProhibitedNotaryExemptionModel(input.vehicleModel)) {
    if (!notaryOpen) {
      return {
        result: 'MANDATORY',
        policyVersion: NOTARY_POLICY_VERSION,
        reason: `La notaría no atiende en ese horario${closedDetail}.${nextSlotSuffix} Vehículo modelo ${input.vehicleModel} está en lista de alto riesgo: notaría obligatoria con garantía estándar (nunca doble garantía).`,
        requiresApproval: false,
        scheduleReasonCode: 'HORARIO_NOTARIA_NO_COINCIDE',
      };
    }
    return {
      result: 'MANDATORY',
      policyVersion: NOTARY_POLICY_VERSION,
      reason: `Vehículo modelo ${input.vehicleModel} está en lista de alto riesgo; notaría obligatoria con garantía estándar sin excepción.`,
      requiresApproval: false,
      scheduleReasonCode: null,
    };
  }

  const isOldCustomer = input.previousRentalsCount >= OLD_CUSTOMER_MIN_PREVIOUS_RENTALS;

  // 2. Tercera vía (independiente del horario cuando se solicita sin notaría / RENIEC o en evaluación legacy sin identityMode):
  // Si el cliente va por notaría dentro de horario (identityMode === 'NOTARY' && notaryOpen), aplica NOTARY_STANDARD.
  if (isOldCustomer && input.biometricVerified && input.thirdPathEligible && (input.identityMode !== 'NOTARY' || !notaryOpen)) {
    if (input.scoreRiskLevel === 'HIGH') {
      return {
        result: 'MANDATORY',
        policyVersion: NOTARY_POLICY_VERSION,
        reason: 'Cliente recurrente pero con evaluación de riesgo alta; requiere trámite notarial con garantía estándar.',
        requiresApproval: false,
        scheduleReasonCode: notaryOpen ? null : 'HORARIO_NOTARIA_NO_COINCIDE',
      };
    }
    return {
      result: 'THIRD_PATH_ELIGIBLE',
      policyVersion: NOTARY_POLICY_VERSION,
      reason:
        'Cliente antiguo con biometría RENIEC favorable y vehículo de menor costo: elegible para la tercera vía (sin notaría, documento de responsabilidad, garantía estándar) bajo aprobación de Gerencia.',
      requiresApproval: true,
      approverRole: 'GERENCIA',
      requiresResponsibilityDocument: true,
      scheduleReasonCode: notaryOpen ? null : 'HORARIO_NOTARIA_NO_COINCIDE',
    };
  }

  // 3. Cliente antiguo sin biométrico favorable (ej. excepción de app RENIEC caída): revisión manual de Gerencia.
  if (isOldCustomer && !input.biometricVerified) {
    return {
      result: 'MANUAL_REVIEW',
      policyVersion: NOTARY_POLICY_VERSION,
      reason:
        'Cliente antiguo sin verificación biométrica favorable registrada; se deriva a revisión manual de Gerencia.',
      requiresApproval: true,
      approverRole: 'GERENCIA',
      scheduleReasonCode: notaryOpen ? null : 'HORARIO_NOTARIA_NO_COINCIDE',
    };
  }

  // 4. Vehículo no prohibido DENTRO del horario de notaría: notaría con garantía estándar (NUNCA doble por ser cliente nuevo).
  if (notaryOpen) {
    return {
      result: 'NOTARY_STANDARD',
      policyVersion: NOTARY_POLICY_VERSION,
      reason: 'Dentro del horario de la notaría: trámite notarial regular con garantía estándar de Flota.',
      requiresApproval: false,
      scheduleReasonCode: null,
    };
  }

  // 5. Vehículo no prohibido FUERA del horario de la notaría: reprogramar o doble garantía bajo autorización de Gerencia.
  return {
    result: 'DOUBLE_DEPOSIT',
    policyVersion: NOTARY_POLICY_VERSION,
    reason: `La notaría no atiende en ese horario${closedDetail}.${nextSlotSuffix} Puede reprogramar a la siguiente ventana o solicitar alquiler sin notaría con doble garantía (2× estándar), sujeto a autorización de Gerencia, biométrico RENIEC favorable y documento de responsabilidad firmado.`,
    requiresApproval: true,
    approverRole: 'GERENCIA',
    requiresResponsibilityDocument: true,
    scheduleReasonCode: 'HORARIO_NOTARIA_NO_COINCIDE',
  };
}
