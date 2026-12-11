import type { ReturnFuelLevel } from './return-status';
import { calculateFuelPenaltyByLines } from './damage-calculator';

/** Origen del monto de la multa de combustible (misma precedencia que close-financial). */
export type FuelPenaltySource = 'MANUAL' | 'RNC_LINES' | 'RECEPTION_LEVEL' | 'NONE';

/**
 * O-69 / O-31 (2026-12-04): desglose de la multa de combustible para la pantalla de Cierre.
 * Única fuente de verdad: líneas del RNC (Formato 06) de entrega vs. devolución x precio por línea.
 * Nunca usa el nivel deprecado de Recepción (`fuelLevelAtReturn`).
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
  /** Máximo de líneas del tablero configurado en Flota; null si falta completar. */
  fuelMaxLines?: number | null;
  /** Monto total de la multa; null si no se puede calcular (falta precio por línea). */
  totalAmount: number | null;
}

export interface FuelPenaltyBreakdownInput {
  manualAmount?: number | null;
  /** @deprecated 2026-12-04 (O-31): ignorado; la multa nunca depende del nivel de Recepción. */
  fuelLevelAtReturn?: ReturnFuelLevel | null;
  pricePerLine?: number | null;
  fuelMaxLines?: number | null;
  deliveryLines: number | null;
  returnLines: number | null;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function buildFuelPenaltyBreakdown(input: FuelPenaltyBreakdownInput): FuelPenaltyBreakdown {
  const { deliveryLines, returnLines } = input;
  const pricePerLine = input.pricePerLine ?? null;
  const fuelMaxLines = input.fuelMaxLines ?? null;
  const missingLines =
    deliveryLines !== null && returnLines !== null ? Math.max(0, deliveryLines - returnLines) : null;
  const base = {
    deliveryLines,
    returnLines,
    missingLines,
    pricePerLine,
    ...(input.fuelMaxLines !== undefined ? { fuelMaxLines } : {}),
  };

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
  return { ...base, source: 'NONE', totalAmount: 0 };
}
