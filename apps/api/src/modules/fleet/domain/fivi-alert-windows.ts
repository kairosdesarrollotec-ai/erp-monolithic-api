import { limaDateStartToUtc, toLimaDateString } from '../../../common/time/lima-time';
import { FIVI_CUTOFF_HOUR_LIMA, FIVI_WEEKDAYS_LIMA, weekdayOfDateOnly } from './fivi-schedule';

/**
 * Avisos de FIVI pendiente (acordado el 17-dic-2026): tres por día de FIVI, el último 20 minutos antes del corte
 * de las 16:00. Horas en America/Lima.
 */
export const FIVI_ALERT_TIMES_LIMA = ['08:00', '12:00', '15:40'] as const;

export interface FiviAlertSlot {
  /** Día de Lima (YYYY-MM-DD) del aviso. */
  dayLima: string;
  /** Hora del aviso (HH:mm, Lima). */
  time: string;
  /** Verdadero para el último aviso del día (el de 20 minutos antes del corte). */
  isLast: boolean;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Aviso que corresponde emitir ahora: el último cuya hora ya pasó, solo en lunes, miércoles o viernes (Lima) y
 * antes del corte. Fuera de esa ventana devuelve null. Si el programador se retrasa, emite el aviso vigente y no
 * los anteriores; la idempotencia por día y hora evita repetirlo.
 */
export function currentFiviAlertSlot(now: Date): FiviAlertSlot | null {
  const dayLima = toLimaDateString(now);
  if (!FIVI_WEEKDAYS_LIMA.includes(weekdayOfDateOnly(dayLima))) return null;
  const dayStartMs = limaDateStartToUtc(dayLima).getTime();
  if (now.getTime() >= dayStartMs + FIVI_CUTOFF_HOUR_LIMA * HOUR_MS) return null;

  let current: FiviAlertSlot | null = null;
  FIVI_ALERT_TIMES_LIMA.forEach((time, index) => {
    const [hh, mm] = time.split(':').map(Number);
    if (now.getTime() >= dayStartMs + (hh * 60 + mm) * MINUTE_MS) {
      current = { dayLima, time, isLast: index === FIVI_ALERT_TIMES_LIMA.length - 1 };
    }
  });
  return current;
}
