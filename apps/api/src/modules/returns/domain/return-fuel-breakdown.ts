import type { ReturnFuelLevel } from './return-status';
import { calculateFuelPenalty, calculateFuelPenaltyByLines } from './damage-calculator';

/** Origen del monto de la multa de combustible (misma precedencia que close-financial). */
export type FuelPenaltySource = 'MANUAL' | 'RNC_LINES' | 'RECEPTION_LEVEL' | 'NONE';

/**
 * O-69: desglose de la multa de combustible para la pantalla de Cierre (p. ej. S/ 200 = 8 líneas x S/ 25).
 * Solo informativo; el monto que se descuenta en close-financial sigue calculándose en ese handler.
 */
export interface FuelPenaltyBreakdown {
  source: FuelPenaltySource;
  /** Líneas del RNC (Formato 06) en la entrega; null si no hay registro. */
  deliveryLines: number | null;
  /** Líneas del RNC al devolver; null si no hay registro. */
  returnLines: number | null;
  /** Líneas faltantes (entrega - devolución, mínimo 0); null si falta alguna lectura. */
  missingLines: number | null;
  /** Precio por línea fijado en Flota; null si no está definido. */
  pricePerLine: number | null;
  /** Monto total de la multa; null si no se puede calcular (falta precio por línea). */
  totalAmount: number | null;
}

export interface FuelPenaltyBreakdownInput {
  manualAmount?: number | null;
  fuelLevelAtReturn?: ReturnFuelLevel | null;
  pricePerLine?: number | null;
  deliveryLines: number | null;
  returnLines: number | null;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function buildFuelPenaltyBreakdown(input: FuelPenaltyBreakdownInput): FuelPenaltyBreakdown {
  const { deliveryLines, returnLines } = input;
  const pricePerLine = input.pricePerLine ?? null;
  const missingLines =
    deliveryLines !== null && returnLines !== null ? Math.max(0, deliveryLines - returnLines) : null;
  const base = { deliveryLines, returnLines, missingLines, pricePerLine };

  if (input.manualAmount !== null && input.manualAmount !== undefined) {
    return { ...base, source: 'MANUAL', totalAmount: round2(input.manualAmount) };
  }
  if (missingLines !== null) {
    try {
      const total = calculateFuelPenaltyByLines(deliveryLines, returnLines, pricePerLine);
      return { ...base, source: 'RNC_LINES', totalAmount: total === null ? null : round2(total) };
    } catch {
      // Hay líneas faltantes pero el vehículo no tiene precio por línea en Flota.
      return { ...base, source: 'RNC_LINES', totalAmount: null };
    }
  }
  if (input.fuelLevelAtReturn) {
    try {
      return { ...base, source: 'RECEPTION_LEVEL', totalAmount: round2(calculateFuelPenalty(input.fuelLevelAtReturn, pricePerLine)) };
    } catch {
      return { ...base, source: 'RECEPTION_LEVEL', totalAmount: null };
    }
  }
  return { ...base, source: 'NONE', totalAmount: 0 };
}
