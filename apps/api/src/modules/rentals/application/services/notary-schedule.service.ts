import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  DEFAULT_NOTARY_NAME,
  DEFAULT_NOTARY_SCOPE_KEY,
  DEFAULT_NOTARY_SCHEDULE_WINDOWS,
  DEFAULT_NOTARY_TIMEZONE,
  DEFAULT_PERU_HOLIDAYS_2026_2027,
} from '../../domain/notary-schedule-defaults';
import {
  NotaryHoliday,
  NotarySchedule,
  NotaryScheduleEvaluation,
  NotaryScheduleWindow,
} from '../../domain/notary-schedule';

export interface PublicNotaryScheduleResponse {
  notaryName: string;
  timezone: string;
  summary: string;
  windows: Array<{ dayOfWeek: number; startTime: string; endTime: string }>;
  evaluation: {
    evaluatedAt: string;
    isOpen: boolean;
    reasonCode: 'OPEN' | 'HORARIO_NOTARIA_NO_COINCIDE';
    closedReason: string | null;
    holidayDescription: string | null;
    nextAvailableSlot: string | null;
    nextAvailableSlotLabel: string | null;
  };
}

/**
 * Servicio de horario de notaría y feriados (F2 · 15-dic-2026).
 * Lee las ventanas configuradas en `notary_schedules` y los feriados activos en `holidays`.
 * Si las tablas todavía no han sido sembradas en un entorno recién migrado, utiliza el
 * respaldo oficial de `notary-schedule-defaults.ts` sin fallar.
 */
@Injectable()
export class NotaryScheduleService {
  constructor(private readonly prisma: PrismaService) {}

  async loadSchedule(scopeKey = DEFAULT_NOTARY_SCOPE_KEY): Promise<NotarySchedule> {
    let rows: Array<{
      notaryName: string;
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      timezone: string;
    }> = [];
    let holidayRows: Array<{
      date: Date;
      description: string;
      scope: string;
    }> = [];

    if (this.prisma?.notarySchedule?.findMany) {
      rows = await this.prisma.notarySchedule.findMany({
        where: { scopeKey, active: true },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        select: {
          notaryName: true,
          dayOfWeek: true,
          startTime: true,
          endTime: true,
          timezone: true,
        },
      });
    }

    if (this.prisma?.holiday?.findMany) {
      holidayRows = await this.prisma.holiday.findMany({
        where: { active: true },
        orderBy: { date: 'asc' },
        select: {
          date: true,
          description: true,
          scope: true,
        },
      });
    }

    const windows: NotaryScheduleWindow[] =
      rows.length > 0
        ? rows.map((r) => ({
            dayOfWeek: r.dayOfWeek,
            startTime: r.startTime,
            endTime: r.endTime,
          }))
        : DEFAULT_NOTARY_SCHEDULE_WINDOWS.map((w) => ({
            dayOfWeek: w.dayOfWeek,
            startTime: w.startTime,
            endTime: w.endTime,
          }));

    const holidays: NotaryHoliday[] =
      holidayRows.length > 0
        ? holidayRows.map((h) => ({
            date: h.date.toISOString().slice(0, 10),
            description: h.description,
            scope: h.scope,
          }))
        : DEFAULT_PERU_HOLIDAYS_2026_2027.map((h) => ({
            date: h.date,
            description: h.description,
            scope: h.scope,
          }));

    const notaryName = rows[0]?.notaryName ?? DEFAULT_NOTARY_NAME;
    const timezone = rows[0]?.timezone ?? DEFAULT_NOTARY_TIMEZONE;

    return new NotarySchedule(windows, holidays, timezone, notaryName);
  }

  async isOpen(dateTime: Date, scopeKey = DEFAULT_NOTARY_SCOPE_KEY): Promise<boolean> {
    const schedule = await this.loadSchedule(scopeKey);
    return schedule.isOpen(dateTime);
  }

  async nextAvailableSlot(dateTime: Date, scopeKey = DEFAULT_NOTARY_SCOPE_KEY): Promise<Date | null> {
    const schedule = await this.loadSchedule(scopeKey);
    return schedule.nextAvailableSlot(dateTime);
  }

  async evaluate(dateTime: Date, scopeKey = DEFAULT_NOTARY_SCOPE_KEY): Promise<NotaryScheduleEvaluation> {
    const schedule = await this.loadSchedule(scopeKey);
    return schedule.evaluate(dateTime);
  }

  async getPublicSchedule(at: Date = new Date(), scopeKey = DEFAULT_NOTARY_SCOPE_KEY): Promise<PublicNotaryScheduleResponse> {
    const schedule = await this.loadSchedule(scopeKey);
    const ev = schedule.evaluate(at);
    return {
      notaryName: schedule.notaryName,
      timezone: schedule.timezone,
      summary: ev.scheduleSummary,
      windows: schedule.windows.map((w) => ({
        dayOfWeek: w.dayOfWeek,
        startTime: w.startTime,
        endTime: w.endTime,
      })),
      evaluation: {
        evaluatedAt: ev.evaluatedAt.toISOString(),
        isOpen: ev.isOpen,
        reasonCode: ev.reasonCode,
        closedReason: ev.closedReason,
        holidayDescription: ev.holidayDescription,
        nextAvailableSlot: ev.nextAvailableSlot ? ev.nextAvailableSlot.toISOString() : null,
        nextAvailableSlotLabel: ev.nextAvailableSlotLabel,
      },
    };
  }
}
