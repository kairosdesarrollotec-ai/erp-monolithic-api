import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { FleetAccessService } from '../services/fleet-access.service';
import { computeNextFiviDueDate } from '../../domain/fivi-schedule';

export interface ListVehicleOperationalRemindersQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  status?: 'PENDING' | 'COMPLETED' | 'OVERDUE';
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Formatos periódicos y cada cuántos días se esperan (FIVI interdiaria, FITVM mensual). */
const PERIODIC_FORMATS: Array<{ formatType: string; days: number }> = [
  { formatType: 'FORMATO_01_FIVI', days: 0 }, // FIVI no usa cadencia en días: lunes, miércoles y viernes 16:00 Lima
  { formatType: 'FORMATO_03_FITVM', days: 30 },
];

export interface VehicleOperationalReminderItem {
  id: string;
  vehicleId: string;
  plate: string | null;
  formatType: string;
  dueDate: Date;
  status: string;
  completedRecordId: string | null;
  completedAt: Date | null;
  createdAt: Date;
}

export interface ListVehicleOperationalRemindersResult {
  items: VehicleOperationalReminderItem[];
  total: number;
}

@Injectable()
export class ListVehicleOperationalRemindersHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
  ) {}

  async execute(query: ListVehicleOperationalRemindersQuery): Promise<ListVehicleOperationalRemindersResult> {
    const { scope } = await this.access.authorize(
      {
        firebaseUid: query.firebaseUid,
        companyId: query.companyId,
        branchId: query.branchId,
      },
      'VIEW_VEHICLE_OPERATIONAL_FORMAT',
    );

    const where = {
      operatingCompanyId: scope.operatingCompanyId,
      ...(query.status ? { status: query.status } : {}),
    };

    const [reminders, total] = await Promise.all([
      this.prisma.vehicleFormatReminder.findMany({
        where,
        include: { vehicle: { select: { plate: true } } },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.vehicleFormatReminder.count({ where }),
    ]);

    // Aviso: una unidad activa que nunca registró una inspección periódica debe aparecer aunque el proceso programado aún no
    // haya generado su recordatorio. Se deriva al consultar (no se persiste) y se resuelve registrando el formato.
    const missing =
      !query.status || query.status === 'PENDING' || query.status === 'OVERDUE'
        ? await this.neverInspected(scope.operatingCompanyId, reminders)
        : [];
    const missingFiltered = query.status ? missing.filter((m) => m.status === query.status) : missing;

    return {
      items: [...reminders.map((r) => ({
        id: r.id,
        vehicleId: r.vehicleId,
        plate: r.vehicle?.plate ?? null,
        formatType: r.formatType,
        dueDate: r.dueDate,
        status: r.status,
        completedRecordId: r.completedRecordId,
        completedAt: r.completedAt,
        createdAt: r.createdAt,
      })), ...missingFiltered].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime()),
      total: total + missingFiltered.length,
    };
  }

  private async neverInspected(
    operatingCompanyId: string,
    reminders: Array<{ vehicleId: string; formatType: string; status: string }>,
  ): Promise<VehicleOperationalReminderItem[]> {
    const vehicles = await this.prisma.vehicle.findMany({
      where: { operatingCompanyId, status: { in: ['AVAILABLE', 'RENTED', 'MAINTENANCE'] } },
      select: { id: true, plate: true, createdAt: true },
    });
    if (vehicles.length === 0) return [];
    const records = await this.prisma.vehicleOperationalRecord.findMany({
      where: {
        vehicleId: { in: vehicles.map((v) => v.id) },
        formatType: { in: PERIODIC_FORMATS.map((f) => f.formatType) },
      },
      select: { vehicleId: true, formatType: true },
      distinct: ['vehicleId', 'formatType'],
    });
    const recorded = new Set(records.map((r) => `${r.vehicleId}:${r.formatType}`));
    const open = new Set(
      reminders.filter((r) => r.status === 'PENDING' || r.status === 'OVERDUE').map((r) => `${r.vehicleId}:${r.formatType}`),
    );
    const now = Date.now();
    const items: VehicleOperationalReminderItem[] = [];
    for (const v of vehicles) {
      for (const f of PERIODIC_FORMATS) {
        const key = `${v.id}:${f.formatType}`;
        if (recorded.has(key) || open.has(key)) continue;
        const dueDate =
          f.formatType === 'FORMATO_01_FIVI'
            ? computeNextFiviDueDate(v.createdAt)
            : new Date(v.createdAt.getTime() + f.days * MS_PER_DAY);
        items.push({
          id: `sin-registro:${key}`,
          vehicleId: v.id,
          plate: v.plate ?? null,
          formatType: f.formatType,
          dueDate,
          status: dueDate.getTime() < now ? 'OVERDUE' : 'PENDING',
          completedRecordId: null,
          completedAt: null,
          createdAt: v.createdAt,
        });
      }
    }
    return items;
  }
}
