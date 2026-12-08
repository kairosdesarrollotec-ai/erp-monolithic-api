/**
 * Ventana de facturación del alquiler (hallazgo N17, ronda 3 del 7-dic-2026).
 *
 * Un alquiler directo (desde una Consulta, sin reserva) no tiene `startAt`/`expectedEndAt` hasta completar la
 * entrega (la salida es inmediata y las fechas se fijan en `complete-delivery`). Antes de entregar, el monto del
 * alquiler y el servicio de conductor de la empresa deben calcularse con los días de la cotización vigente
 * (`estimatedDays`), igual que luego fija `complete-delivery`. Sin esta ventana el cálculo daba 0 o 1 día.
 *
 * Prioridad de cada extremo:
 *   inicio: `startAt` del alquiler -> inicio de la reserva -> `fallbackStartAt` (ahora/creación)
 *   fin:    `expectedEndAt` del alquiler -> fin de la reserva -> inicio + `estimatedDays` -> null
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export interface BillingWindowInput {
  startAt: Date | null;
  expectedEndAt: Date | null;
  reservationStartAt?: Date | null;
  reservationEndAt?: Date | null;
  /** Días de la cotización vigente más reciente de la consulta de origen (alquiler directo). */
  estimatedDays?: number | null;
  /** Inicio provisional cuando aún no hay fecha (momento de cálculo o de creación). */
  fallbackStartAt: Date;
}

export interface BillingWindow {
  startAt: Date;
  expectedEndAt: Date | null;
}

export function resolveBillingWindow(input: BillingWindowInput): BillingWindow {
  const startAt = input.startAt ?? input.reservationStartAt ?? input.fallbackStartAt;
  let expectedEndAt = input.expectedEndAt ?? input.reservationEndAt ?? null;
  if (!expectedEndAt && input.estimatedDays && input.estimatedDays > 0) {
    expectedEndAt = new Date(startAt.getTime() + input.estimatedDays * DAY_MS);
  }
  return { startAt, expectedEndAt };
}
