import { limaDateStartToUtc, toLimaDateString } from '../../../common/time/lima-time';

/**
 * Regla de la FIVI (Formato 01, inspección vehicular interdiaria) acordada con Gerencia el 14-dic-2026:
 * se aplica lunes, miércoles y viernes hasta las 16:00 (hora de Lima). Un FIVI vale hasta el siguiente día de FIVI; ese día sigue usable hasta las 16:00 y,
 * si no se renovó, desde las 16:00 el vehículo queda bloqueado el mismo día (confirmado por Russbel el 18-dic-2026). Los valores están aquí para poder cambiarlos en un solo lugar.
 */
export const FIVI_WEEKDAYS_LIMA: readonly number[] = [1, 3, 5]; // 0 = domingo ... 6 = sábado
export const FIVI_CUTOFF_HOUR_LIMA = 16;

const HOUR_MS = 60 * 60 * 1000;

function addDaysToDateOnly(dateOnly: string, days: number): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function weekdayOfDateOnly(dateOnly: string): number {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Vencimiento (16:00 Lima) del primer día de FIVI (lunes, miércoles o viernes) posterior al día de Lima del instante base. */
export function computeNextFiviDueDate(baseInstant: Date): Date {
  let day = toLimaDateString(baseInstant);
  for (let i = 0; i < 7; i += 1) {
    day = addDaysToDateOnly(day, 1);
    if (FIVI_WEEKDAYS_LIMA.includes(weekdayOfDateOnly(day))) {
      return new Date(limaDateStartToUtc(day).getTime() + FIVI_CUTOFF_HOUR_LIMA * HOUR_MS);
    }
  }
  /* istanbul ignore next: inalcanzable mientras FIVI_WEEKDAYS_LIMA tenga al menos un día */
  throw new RangeError('FIVI_WEEKDAYS_LIMA no puede estar vacío');
}

/** Instante desde el cual el vehículo queda bloqueado por un FIVI no hecho: el propio corte (16:00 Lima) del día de vencimiento. */
export function fiviBlockingStartsAt(dueDate: Date): Date {
  return dueDate;
}

export type FiviStatus = 'AL_DIA' | 'VENCE_HOY' | 'VENCIDO' | 'SIN_REGISTRO';

/**
 * Estado de FIVI de un vehículo para la lista de Flota. `lastPerformedAt` es la fecha del último FIVI registrado (null
 * si nunca se hizo). El vencimiento vigente es el del siguiente día de FIVI posterior al último registro. El bloqueo real
 * (fiviBlockingStartsAt) empieza en el mismo instante en que pasa a VENCIDO (16:00 Lima del día de vencimiento).
 */
export function computeFiviStatus(lastPerformedAt: Date | null, now: Date): { fiviDueAt: Date | null; fiviStatus: FiviStatus } {
  if (!lastPerformedAt) return { fiviDueAt: null, fiviStatus: 'SIN_REGISTRO' };
  const fiviDueAt = computeNextFiviDueDate(lastPerformedAt);
  if (fiviDueAt.getTime() <= now.getTime()) return { fiviDueAt, fiviStatus: 'VENCIDO' };
  const dueToday = toLimaDateString(fiviDueAt) === toLimaDateString(now);
  return { fiviDueAt, fiviStatus: dueToday ? 'VENCE_HOY' : 'AL_DIA' };
}
