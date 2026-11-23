import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { computeReminderDueDateLima, formatLimaDMY } from '../../../../common/time/lima-time';

export interface VehicleAvailabilityCheck {
  available: boolean;
  blockingReasons: string[];
  warnings: string[];
  blockingIncidentId?: string;
  primaryMessage?: string;
}

@Injectable()
export class VehicleOperationalAvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
  ) {}

  async checkAvailability(vehicleId: string): Promise<VehicleAvailabilityCheck> {
    const now = this.clock.now();
    const blockingReasons: string[] = [];
    const warnings: string[] = [];
    let blockingIncidentId: string | undefined;

    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: {
        id: true,
        createdAt: true,
        status: true,
      },
    });

    if (!vehicle) {
      return {
        available: false,
        blockingReasons: ['Vehículo no encontrado.'],
        warnings: [],
        primaryMessage: 'Vehículo no encontrado.',
      };
    }

    // 1. Incidencias abiertas o en vía legal ligadas a cualquier alquiler del vehículo
    const activeIncidents = await this.prisma.incident.findMany({
      where: {
        rental: { vehicleId },
        status: { in: ['ABIERTA', 'VIA_LEGAL'] },
      },
      select: {
        id: true,
        severity: true,
        status: true,
        description: true,
      },
    });

    for (const inc of activeIncidents) {
      if (inc.severity === 'GRAVE') {
        const stateStr = inc.status === 'VIA_LEGAL' ? 'en vía legal' : 'abierta';
        blockingReasons.push(`No disponible: Incidente GRAVE ${stateStr} (${inc.description})`);
        if (!blockingIncidentId) {
          blockingIncidentId = inc.id;
        }
      } else if (inc.severity === 'LEVE') {
        warnings.push(`Advertencia: Incidente LEVE abierto (${inc.description})`);
      }
    }

    // 2. Formato 05 (RIO) con observación pendiente de subsanación
    const pendingRio = await this.prisma.vehicleOperationalRecord.findFirst({
      where: {
        vehicleId,
        formatType: 'FORMATO_05_RIO',
        observationStatus: 'PENDIENTE',
      },
      orderBy: { performedAt: 'desc' },
      select: { id: true, observations: true, performedAt: true },
    });

    if (pendingRio) {
      blockingReasons.push('No disponible: Formato 05 (RIO) con observación pendiente de subsanación');
    }

    // 3. Formato 01 (FIVI - 2 días)
    const openFivi = await this.prisma.vehicleFormatReminder.findFirst({
      where: {
        vehicleId,
        formatType: 'FORMATO_01_FIVI',
        status: { in: ['PENDING', 'OVERDUE'] },
      },
      orderBy: { dueDate: 'asc' },
      select: { dueDate: true },
    });

    if (openFivi) {
      if (openFivi.dueDate < now) {
        blockingReasons.push(`No disponible: Formato 01 (FIVI) vencido desde ${formatLimaDMY(openFivi.dueDate)}`);
      }
    } else {
      const lastFivi = await this.prisma.vehicleOperationalRecord.findFirst({
        where: { vehicleId, formatType: 'FORMATO_01_FIVI' },
        orderBy: { performedAt: 'desc' },
        select: { performedAt: true },
      });
      const baseDate = lastFivi?.performedAt ?? vehicle.createdAt;
      const dueDate = computeReminderDueDateLima(baseDate, 2);
      if (dueDate < now) {
        if (lastFivi) {
          blockingReasons.push(`No disponible: Formato 01 (FIVI) vencido desde ${formatLimaDMY(dueDate)}`);
        } else {
          blockingReasons.push(`No disponible: Formato 01 (FIVI) sin registrar desde ${formatLimaDMY(vehicle.createdAt)}`);
        }
      }
    }

    // 4. Formato 03 (FITVM - 30 días)
    const openFitvm = await this.prisma.vehicleFormatReminder.findFirst({
      where: {
        vehicleId,
        formatType: 'FORMATO_03_FITVM',
        status: { in: ['PENDING', 'OVERDUE'] },
      },
      orderBy: { dueDate: 'asc' },
      select: { dueDate: true },
    });

    if (openFitvm) {
      if (openFitvm.dueDate < now) {
        blockingReasons.push(`No disponible: Formato 03 (FITVM) vencido desde ${formatLimaDMY(openFitvm.dueDate)}`);
      }
    } else {
      const lastFitvm = await this.prisma.vehicleOperationalRecord.findFirst({
        where: { vehicleId, formatType: 'FORMATO_03_FITVM' },
        orderBy: { performedAt: 'desc' },
        select: { performedAt: true },
      });
      const baseDate = lastFitvm?.performedAt ?? vehicle.createdAt;
      const dueDate = computeReminderDueDateLima(baseDate, 30);
      if (dueDate < now) {
        if (lastFitvm) {
          blockingReasons.push(`No disponible: Formato 03 (FITVM) vencido desde ${formatLimaDMY(dueDate)}`);
        } else {
          blockingReasons.push(`No disponible: Formato 03 (FITVM) sin registrar desde ${formatLimaDMY(vehicle.createdAt)}`);
        }
      }
    }

    const available = blockingReasons.length === 0;
    return {
      available,
      blockingReasons,
      warnings,
      blockingIncidentId,
      primaryMessage: blockingReasons.length > 0 ? blockingReasons.join('; ') : undefined,
    };
  }
}
