import {
  DEFAULT_NOTARY_NAME,
  DEFAULT_NOTARY_SCHEDULE_WINDOWS,
  DEFAULT_NOTARY_TIMEZONE,
  DEFAULT_PERU_HOLIDAYS_2026_2027,
} from './notary-schedule-defaults';

export interface NotaryScheduleWindow {
  /** 0 = domingo, 1 = lunes, ..., 6 = sábado */
  dayOfWeek: number;
  /** Hora inicio inclusiva (HH:mm) */
  startTime: string;
  /** Hora fin exclusiva (HH:mm) */
  endTime: string;
}

export interface NotaryHoliday {
  /** YYYY-MM-DD */
  date: string;
  description: string;
  scope?: string;
}

export interface NotaryScheduleEvaluation {
  isOpen: boolean;
  reasonCode: 'OPEN' | 'HORARIO_NOTARIA_NO_COINCIDE';
  closedReason: string | null;
  holidayDescription: string | null;
  nextAvailableSlot: Date | null;
  nextAvailableSlotLabel: string | null;
  scheduleSummary: string;
  notaryName: string;
  timezone: string;
  evaluatedAt: Date;
}

interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hour: number;
  minute: number;
  dateStr: string;
  minuteOfDay: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const WEEKDAY_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'] as const;

function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number.parseInt(hStr, 10) * 60 + Number.parseInt(mStr, 10);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getZonedParts(date: Date, timezone: string): LocalDateTimeParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const map = new Map<string, string>();
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') map.set(part.type, part.value);
  }
  const year = Number.parseInt(map.get('year') ?? '1970', 10);
  const month = Number.parseInt(map.get('month') ?? '1', 10);
  const day = Number.parseInt(map.get('day') ?? '1', 10);
  const rawHour = Number.parseInt(map.get('hour') ?? '0', 10);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number.parseInt(map.get('minute') ?? '0', 10);
  const weekdayStr = map.get('weekday') ?? 'Sun';
  const dayOfWeek = WEEKDAY_INDEX[weekdayStr] ?? 0;
  return {
    year,
    month,
    day,
    dayOfWeek,
    hour,
    minute,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    minuteOfDay: hour * 60 + minute,
  };
}

/**
 * Convierte una fecha/hora local en `timezone` a un objeto Date (UTC exacto) usando corrección de offset IANA.
 */
function zonedLocalToUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  // Estimación inicial interpretando la hora local como UTC y ajustando por la diferencia real en `timezone`.
  const approxUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const check = getZonedParts(new Date(approxUtcMs), timezone);
  const checkAsUtcMs = Date.UTC(check.year, check.month - 1, check.day, check.hour, check.minute, 0, 0);
  const offsetMs = checkAsUtcMs - approxUtcMs;
  const exactUtcMs = approxUtcMs - offsetMs;
  // Segunda pasada por seguridad ante posibles cambios de horario de verano en otras zonas.
  const verify = getZonedParts(new Date(exactUtcMs), timezone);
  const verifyAsUtcMs = Date.UTC(verify.year, verify.month - 1, verify.day, verify.hour, verify.minute, 0, 0);
  const residualMs = verifyAsUtcMs - approxUtcMs;
  return new Date(exactUtcMs - residualMs);
}

function addCalendarDays(year: number, month: number, day: number, delta: number): { year: number; month: number; day: number; dayOfWeek: number; dateStr: string } {
  const d = new Date(Date.UTC(year, month - 1, day + delta, 12, 0, 0));
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const dd = d.getUTCDate();
  return {
    year: y,
    month: m,
    day: dd,
    dayOfWeek: d.getUTCDay(),
    dateStr: `${y}-${pad2(m)}-${pad2(dd)}`,
  };
}

export function formatSlotInTimezone(date: Date, timezone = DEFAULT_NOTARY_TIMEZONE): string {
  const p = getZonedParts(date, timezone);
  const dayName = WEEKDAY_ES[p.dayOfWeek] ?? '';
  return `${dayName} ${pad2(p.day)}/${pad2(p.month)}/${p.year} ${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * Motor de horario de notaría configurable (F2 · 15-dic-2026).
 * Convención de bordes: inicio incluido, fin excluido -> [startTime, endTime).
 * Por ejemplo: 08:30 abierto, 13:00 refrigerio (cerrado), 15:00 abierto, 19:00 cerrado, sábado 13:00 cerrado.
 */
export class NotarySchedule {
  private readonly windowsByDay: Map<number, Array<{ startMin: number; endMin: number; startTime: string; endTime: string }>>;
  private readonly holidayByDate: Map<string, NotaryHoliday>;

  constructor(
    public readonly windows: readonly NotaryScheduleWindow[],
    public readonly holidays: readonly NotaryHoliday[],
    public readonly timezone: string = DEFAULT_NOTARY_TIMEZONE,
    public readonly notaryName: string = DEFAULT_NOTARY_NAME,
  ) {
    this.windowsByDay = new Map();
    for (const w of windows) {
      const startMin = parseTimeToMinutes(w.startTime);
      const endMin = parseTimeToMinutes(w.endTime);
      if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) continue;
      const list = this.windowsByDay.get(w.dayOfWeek) ?? [];
      list.push({ startMin, endMin, startTime: w.startTime, endTime: w.endTime });
      list.sort((a, b) => a.startMin - b.startMin);
      this.windowsByDay.set(w.dayOfWeek, list);
    }

    this.holidayByDate = new Map();
    for (const h of holidays) {
      this.holidayByDate.set(h.date, h);
    }
  }

  static createDefault(): NotarySchedule {
    return new NotarySchedule(
      DEFAULT_NOTARY_SCHEDULE_WINDOWS.map((w) => ({
        dayOfWeek: w.dayOfWeek,
        startTime: w.startTime,
        endTime: w.endTime,
      })),
      DEFAULT_PERU_HOLIDAYS_2026_2027.map((h) => ({
        date: h.date,
        description: h.description,
        scope: h.scope,
      })),
      DEFAULT_NOTARY_TIMEZONE,
      DEFAULT_NOTARY_NAME,
    );
  }

  isOpen(dateTime: Date): boolean {
    const p = getZonedParts(dateTime, this.timezone);
    if (this.holidayByDate.has(p.dateStr)) return false;
    const dayWindows = this.windowsByDay.get(p.dayOfWeek) ?? [];
    return dayWindows.some((w) => p.minuteOfDay >= w.startMin && p.minuteOfDay < w.endMin);
  }

  nextAvailableSlot(dateTime: Date): Date | null {
    if (this.isOpen(dateTime)) return new Date(dateTime.getTime());

    const p = getZonedParts(dateTime, this.timezone);
    // Buscar en el resto del día actual si no es feriado
    if (!this.holidayByDate.has(p.dateStr)) {
      const todayWindows = this.windowsByDay.get(p.dayOfWeek) ?? [];
      const nextToday = todayWindows.find((w) => w.startMin > p.minuteOfDay);
      if (nextToday) {
        const h = Math.floor(nextToday.startMin / 60);
        const m = nextToday.startMin % 60;
        return zonedLocalToUtcDate(p.year, p.month, p.day, h, m, this.timezone);
      }
    }

    // Buscar hasta 30 días hacia adelante saltando domingos y feriados
    for (let offset = 1; offset <= 30; offset += 1) {
      const nextDay = addCalendarDays(p.year, p.month, p.day, offset);
      if (this.holidayByDate.has(nextDay.dateStr)) continue;
      const dayWindows = this.windowsByDay.get(nextDay.dayOfWeek) ?? [];
      if (dayWindows.length > 0) {
        const first = dayWindows[0];
        const h = Math.floor(first.startMin / 60);
        const m = first.startMin % 60;
        return zonedLocalToUtcDate(nextDay.year, nextDay.month, nextDay.day, h, m, this.timezone);
      }
    }
    return null;
  }

  getSummary(): string {
    const mon = this.windowsByDay.get(1) ?? [];
    const sat = this.windowsByDay.get(6) ?? [];
    const monDesc =
      mon.length === 2
        ? `Lun–Vie ${mon[0].startTime}–${mon[1].endTime} (refrigerio ${mon[0].endTime}–${mon[1].startTime})`
        : mon.map((w) => `${w.startTime}–${w.endTime}`).join(', ') || 'Lun–Vie cerrado';
    const satDesc =
      sat.length > 0
        ? `Sáb ${sat.map((w) => `${w.startTime}–${w.endTime}`).join(', ')}`
        : 'Sáb cerrado';
    return `${this.notaryName} (${this.timezone}): ${monDesc}; ${satDesc}; Dom y feriados cerrado.`;
  }

  evaluate(dateTime: Date): NotaryScheduleEvaluation {
    const p = getZonedParts(dateTime, this.timezone);
    const holiday = this.holidayByDate.get(p.dateStr) ?? null;
    const dayWindows = this.windowsByDay.get(p.dayOfWeek) ?? [];
    const open = !holiday && dayWindows.some((w) => p.minuteOfDay >= w.startMin && p.minuteOfDay < w.endMin);

    if (open) {
      return {
        isOpen: true,
        reasonCode: 'OPEN',
        closedReason: null,
        holidayDescription: null,
        nextAvailableSlot: null,
        nextAvailableSlotLabel: null,
        scheduleSummary: this.getSummary(),
        notaryName: this.notaryName,
        timezone: this.timezone,
        evaluatedAt: dateTime,
      };
    }

    let closedReason: string;
    if (holiday) {
      closedReason = `Feriado nacional (${holiday.description})`;
    } else if (dayWindows.length === 0) {
      closedReason = `${WEEKDAY_ES[p.dayOfWeek] === 'domingo' ? 'Domingo' : 'Día sin atención'} (la notaría no atiende)`;
    } else if (p.minuteOfDay < dayWindows[0].startMin) {
      closedReason = `Antes del inicio de atención (${dayWindows[0].startTime})`;
    } else if (
      dayWindows.length >= 2 &&
      p.minuteOfDay >= dayWindows[0].endMin &&
      p.minuteOfDay < dayWindows[1].startMin
    ) {
      closedReason = `Horario de refrigerio (${dayWindows[0].endTime} a ${dayWindows[1].startTime})`;
    } else {
      const last = dayWindows[dayWindows.length - 1];
      closedReason = `Fuera del horario de atención (cierre ${last.endTime})`;
    }

    const nextSlot = this.nextAvailableSlot(dateTime);
    return {
      isOpen: false,
      reasonCode: 'HORARIO_NOTARIA_NO_COINCIDE',
      closedReason,
      holidayDescription: holiday?.description ?? null,
      nextAvailableSlot: nextSlot,
      nextAvailableSlotLabel: nextSlot ? formatSlotInTimezone(nextSlot, this.timezone) : null,
      scheduleSummary: this.getSummary(),
      notaryName: this.notaryName,
      timezone: this.timezone,
      evaluatedAt: dateTime,
    };
  }
}
