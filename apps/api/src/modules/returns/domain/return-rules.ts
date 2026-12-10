import { DamageOrigin, DamageSeverity, ReturnStatus } from './return-status';

export interface DamageLike {
  readonly origin: DamageOrigin;
  readonly severity: DamageSeverity;
  readonly estimatedAmount: number | null;
}

export type VehicleStatusAfterReturn = 'AVAILABLE' | 'MAINTENANCE';

/**
 * DR-DEV-001 / NFR-KAI-008: la garantía no se libera ni la devolución se cierra con incidencias abiertas.
 * Modelo físico actual (sin tabla `incidents`): una incidencia está abierta cuando
 *  - la inspección declaró daños (CON_DANOS) y aún no se evaluó ninguno, o
 *  - existe un daño TÉCNICO sin monto del informe externo de Motrix (BR-DEV-006, RSK-DEV-001).
 */
export function findOpenIncidents(status: ReturnStatus, damages: readonly DamageLike[]): string[] {
  const open: string[] = [];
  if (status === 'CON_DANOS' && damages.length === 0) {
    open.push('DANOS_SIN_EVALUAR');
  }
  const pendingTechnical = damages.filter((d) => d.origin === 'TECHNICAL' && d.estimatedAmount === null).length;
  if (pendingTechnical > 0) {
    open.push(`DANO_TECNICO_SIN_MONTO_DE_INFORME(${pendingTechnical})`);
  }
  return open;
}

/** Etiqueta con la que una incidencia ABIERTA real (modulo Incidencias) aparece en `INCIDENT_STILL_OPEN`. */
export function openIncidentLabel(incidentId: string): string {
  return `INCIDENCIA_ABIERTA(${incidentId})`;
}

/** Flota tras cerrar: todo daño técnico o grave deja la unidad en MAINTENANCE; si no, vuelve a AVAILABLE. */
export function resolveVehicleStatusAfterReturn(damages: readonly DamageLike[]): VehicleStatusAfterReturn {
  return damages.some((d) => d.origin === 'TECHNICAL' || d.severity === 'GRAVE') ? 'MAINTENANCE' : 'AVAILABLE';
}

/** BR-DEV-007: un daño grave siempre lleva al cliente a ROJO (el semáforo nunca retrocede, BR-DEV-008). */
export function requiresRedRiskStatus(severity: DamageSeverity): boolean {
  return severity === 'GRAVE';
}

export function appendNotes(existing: string | null | undefined, ...parts: Array<string | undefined>): string | undefined {
  const additions = parts.map((p) => p?.trim()).filter((p): p is string => !!p);
  if (additions.length === 0) return undefined;
  return [existing?.trim(), ...additions].filter((p): p is string => !!p).join('\n');
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** DEV-01/DEV-03: solo un alquiler en curso puede entrar a devolución (RentalNotReturnableError en otro caso). */
export function isReturnableRentalStatus(status: string): boolean {
  return status === 'ACTIVE' || status === 'RETURN_IN_PROGRESS';
}

/** H-D3 (10-dic-2026): detecta si la devolución fue entregada por un tercero distinto del titular. */
export function isThirdPartyReturn(input: {
  customerPresent?: boolean | null;
  returnIdentityMatchesHolder?: boolean | null;
  responsibilitySignerIsHolder?: boolean | null;
}): boolean {
  return (
    input.customerPresent === false ||
    input.returnIdentityMatchesHolder === false ||
    input.responsibilitySignerIsHolder === false
  );
}

/**
 * H-D3 (10-dic-2026): parámetro configurable `DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION` (default false).
 * Si es true, impide cerrar una devolución entregada por tercero sin notificación formal registrada al titular.
 */
export function requiresHolderNotificationOnThirdPartyReturn(): boolean {
  const raw = process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

/**
 * H-D4 (10-dic-2026): parámetro configurable `DEVOLUCION_RESPONSABILIDAD_SIEMPRE` (default false).
 * Si es true, exige el documento de responsabilidad firmado también cuando devuelve el titular.
 */
export function requiresResponsibilityDocumentAlways(): boolean {
  const raw = process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

/**
 * H-D4 (10-dic-2026): el documento de responsabilidad es obligatorio solo cuando devuelve un tercero
 * (o si DEVOLUCION_RESPONSABILIDAD_SIEMPRE=true). Cuando devuelve el titular es opcional.
 */
export function isResponsibilityDocumentRequired(input: {
  customerPresent?: boolean | null;
  returnIdentityMatchesHolder?: boolean | null;
  responsibilitySignerIsHolder?: boolean | null;
}): boolean {
  if (requiresResponsibilityDocumentAlways()) return true;
  return isThirdPartyReturn(input);
}

/** Punto 3 (10-dic-2026): indicador explícito de resolución de garantía para evitar deducciones en la web. */
export type GuaranteeResolution = 'LIBERAR' | 'RETENER_TODO' | 'SIN_GARANTIA';

export function resolveGuaranteeResolution(input: {
  depositRequired?: boolean | null;
  guaranteeAmount?: number | null;
  refundedAmount?: number | null;
  totalCharges?: number | null;
  depositStatus?: string | null;
}): GuaranteeResolution {
  if (input.depositRequired === false) return 'SIN_GARANTIA';
  if (input.refundedAmount !== null && input.refundedAmount !== undefined) {
    return input.refundedAmount > 0 ? 'LIBERAR' : 'RETENER_TODO';
  }
  if (input.depositStatus === 'RETAINED') return 'RETENER_TODO';
  if (input.depositStatus === 'RETURNED' || input.depositStatus === 'PARTIALLY_RETAINED') return 'LIBERAR';
  if (
    input.guaranteeAmount !== null &&
    input.guaranteeAmount !== undefined &&
    input.totalCharges !== null &&
    input.totalCharges !== undefined
  ) {
    return input.totalCharges >= input.guaranteeAmount ? 'RETENER_TODO' : 'LIBERAR';
  }
  return 'LIBERAR';
}
