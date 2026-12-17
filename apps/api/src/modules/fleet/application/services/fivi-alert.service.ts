import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { limaDateStartToUtc } from '../../../../common/time/lima-time';
import { currentFiviAlertSlot, FIVI_ALERT_TIMES_LIMA } from '../../domain/fivi-alert-windows';
import { FIVI_CUTOFF_HOUR_LIMA } from '../../domain/fivi-schedule';
import { VehicleFormatReminderScheduler } from './vehicle-format-reminder.scheduler';

export const FIVI_ALERT_ROLES = ['GERENCIA', 'CAMPO'] as const;
export const FIVI_ALERT_NOTIFICATION_TYPE = 'FIVI_PENDING';
const MAX_PLATES_IN_TITLE = 3;

export interface FiviAlertRunSummary {
  remindersCreated: number;
  remindersMarkedOverdue: number;
  alertsCreated: number;
}

interface ActiveVehicle {
  id: string;
  plate: string | null;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string | null;
}

/**
 * Recordatorios y avisos de campana de la FIVI (Formato 01). En cada pasada:
 *  1. genera los recordatorios que falten y marca como vencidos los que pasaron el corte (generador existente);
 *  2. si corresponde un aviso (08:00, 12:00 o 15:40 de Lima en lunes, miércoles o viernes), notifica a Gerencia y
 *     Campo de cada sede con los vehículos activos que aún no tienen FIVI ese día. Idempotente por día, hora, sede y
 *     destinatario.
 */
@Injectable()
export class FiviAlertService {
  private readonly logger = new Logger(FiviAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
    private readonly reminders: VehicleFormatReminderScheduler,
  ) {}

  async run(): Promise<FiviAlertRunSummary> {
    const now = this.clock.now();
    const summary: FiviAlertRunSummary = { remindersCreated: 0, remindersMarkedOverdue: 0, alertsCreated: 0 };

    const vehicles: ActiveVehicle[] = await this.prisma.vehicle.findMany({
      where: { status: { in: ['AVAILABLE', 'RENTED', 'MAINTENANCE'] } },
      select: { id: true, plate: true, organizationId: true, operatingCompanyId: true, branchId: true },
    });
    if (vehicles.length === 0) return summary;

    const companies = new Map<string, { organizationId: string; operatingCompanyId: string }>();
    for (const v of vehicles) {
      companies.set(`${v.organizationId}:${v.operatingCompanyId}`, {
        organizationId: v.organizationId,
        operatingCompanyId: v.operatingCompanyId,
      });
    }
    for (const company of companies.values()) {
      try {
        const result = await this.reminders.run(company.operatingCompanyId, company.organizationId);
        summary.remindersCreated += result.created;
        summary.remindersMarkedOverdue += result.markedOverdue;
      } catch (error) {
        this.logger.error(`No se pudieron generar los recordatorios de FIVI: ${(error as Error).name}`);
      }
    }

    const slot = currentFiviAlertSlot(now);
    if (!slot) return summary;

    const dayStart = limaDateStartToUtc(slot.dayLima);
    const done = await this.prisma.vehicleOperationalRecord.findMany({
      where: {
        vehicleId: { in: vehicles.map((v) => v.id) },
        formatType: 'FORMATO_01_FIVI',
        performedAt: { gte: dayStart },
      },
      select: { vehicleId: true },
      distinct: ['vehicleId'],
    });
    const doneIds = new Set(done.map((r) => r.vehicleId));

    const pendingByBranch = new Map<string, { scope: ActiveVehicle; plates: string[]; count: number }>();
    for (const v of vehicles) {
      if (doneIds.has(v.id) || !v.branchId) continue;
      const key = `${v.organizationId}:${v.operatingCompanyId}:${v.branchId}`;
      const entry = pendingByBranch.get(key) ?? { scope: v, plates: [], count: 0 };
      entry.count += 1;
      if (v.plate && entry.plates.length < MAX_PLATES_IN_TITLE) entry.plates.push(v.plate);
      pendingByBranch.set(key, entry);
    }

    const cutoff = `${String(FIVI_CUTOFF_HOUR_LIMA).padStart(2, '0')}:00`;
    for (const entry of pendingByBranch.values()) {
      const { scope } = entry;
      const branchId = scope.branchId as string;
      const assignments = await this.prisma.userCompanyAssignment.findMany({
        where: {
          organizationId: scope.organizationId,
          companyId: scope.operatingCompanyId,
          branchId,
          active: true,
          validFrom: { lte: now },
          OR: [{ validUntil: null }, { validUntil: { gte: now } }],
          roleRecord: { key: { in: [...FIVI_ALERT_ROLES] } },
        },
        select: { firebaseUid: true },
      });
      const uids = [...new Set(assignments.map((a) => a.firebaseUid))];
      if (uids.length === 0) continue;

      const plates = entry.plates.join(', ') + (entry.count > entry.plates.length ? ' y otros' : '');
      const title = slot.isLast
        ? `Último aviso FIVI: ${entry.count} vehículo(s) sin inspección (${plates}). Quedan 20 minutos para las ${cutoff}.`
        : `FIVI pendiente hoy: ${entry.count} vehículo(s) sin inspección (${plates}). Plazo: ${cutoff}.`;

      const result = await this.prisma.notificationReadModel.createMany({
        data: uids.map((uid) => ({
          organizationId: scope.organizationId,
          companyId: scope.operatingCompanyId,
          branchId,
          recipientFirebaseUid: uid,
          notificationType: FIVI_ALERT_NOTIFICATION_TYPE,
          isEscalated: slot.isLast,
          title,
          deepLink: '/flota',
          sourceEventId: `fivi-alert:${slot.dayLima}:${slot.time}:${branchId}:${uid}`,
        })),
        skipDuplicates: true,
      });
      summary.alertsCreated += result.count;
    }

    if (summary.alertsCreated > 0) {
      this.logger.log(`Avisos de FIVI de las ${slot.time} (${FIVI_ALERT_TIMES_LIMA.length} por día): ${summary.alertsCreated} emitidos.`);
    }
    return summary;
  }
}
