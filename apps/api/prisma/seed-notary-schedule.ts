import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_NOTARY_SCHEDULE_WINDOWS,
  DEFAULT_PERU_HOLIDAYS_2026_2027,
} from '../src/modules/rentals/domain/notary-schedule-defaults';

export interface SeedNotaryScheduleResult {
  schedulesUpserted: number;
  holidaysUpserted: number;
}

export async function seedNotaryScheduleAndHolidays(
  prisma: PrismaClient,
): Promise<SeedNotaryScheduleResult> {
  let schedulesUpserted = 0;
  for (const w of DEFAULT_NOTARY_SCHEDULE_WINDOWS) {
    await prisma.notarySchedule.upsert({
      where: {
        scopeKey_dayOfWeek_startTime_endTime: {
          scopeKey: w.scopeKey,
          dayOfWeek: w.dayOfWeek,
          startTime: w.startTime,
          endTime: w.endTime,
        },
      },
      create: {
        scopeKey: w.scopeKey,
        notaryName: w.notaryName,
        dayOfWeek: w.dayOfWeek,
        startTime: w.startTime,
        endTime: w.endTime,
        timezone: w.timezone,
        active: true,
      },
      update: {
        notaryName: w.notaryName,
        timezone: w.timezone,
        active: true,
      },
    });
    schedulesUpserted += 1;
  }

  let holidaysUpserted = 0;
  for (const h of DEFAULT_PERU_HOLIDAYS_2026_2027) {
    const dateValue = new Date(`${h.date}T00:00:00.000Z`);
    await prisma.holiday.upsert({
      where: {
        date_scope: {
          date: dateValue,
          scope: h.scope,
        },
      },
      create: {
        date: dateValue,
        description: h.description,
        scope: h.scope,
        source: h.source,
        needsReview: h.needsReview,
        active: true,
      },
      update: {
        description: h.description,
        source: h.source,
        needsReview: h.needsReview,
        active: true,
      },
    });
    holidaysUpserted += 1;
  }

  return { schedulesUpserted, holidaysUpserted };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const result = await seedNotaryScheduleAndHolidays(prisma);
    console.log(
      `[seed-notary-schedule] Ventanas sembradas/actualizadas: ${result.schedulesUpserted}, feriados Perú 2026-2027: ${result.holidaysUpserted}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (typeof require !== 'undefined' && require.main === module) {
  main().catch((err) => {
    console.error('[seed-notary-schedule] Error:', err);
    process.exit(1);
  });
}
