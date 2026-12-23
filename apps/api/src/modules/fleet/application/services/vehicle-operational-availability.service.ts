import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { computeReminderDueDateLima, formatLimaDMY } from '../../../../common/time/lima-time';
import { rioBlocksVehicle } from '../../domain/vehicle-operational-format';
import { computeFiviStatus, computeNextFiviDueDate, fiviBlockingStartsAt, FiviStatus } from '../../domain/fivi-schedule';
import { expiredDocumentBlockingReason, VehicleDocumentStatusService } from './vehicle-document-status.service';

export interface PendingRioItem {
  id: string;
  sourceFormatType: string | null;
  sourceZone: string | null;
  sourceItem: string | null;
  observations: string | null;
  severityGrade: string | null;
  performedAt: string | null;
}

export interface VehicleAvailabilityCheck {
  available: boolean;
  blockingReasons: string[];
  warnings: string[];
  blockingIncidentId?: string;
  primaryMessage?: string;
  pendingRioItems?: PendingRioItem[];
  vehiclePlate?: string | null;
  vehicleBrand?: string | null;
  vehicleModel?: string | null;
}

@Injectable()
export class VehicleOperationalAvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
    /** 18-dic-2026 (#64/#8): SOAT / revisión técnica vencidos bloquean. Opcional para los specs previos. */
    @Optional() private readonly documentStatus?: VehicleDocumentStatusService,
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

    // 2. Formato 05 (RIO) con observación pendiente de subsanación. Solo la grave o la aún sin clasificar bloquea;
    // la leve y la moderada quedan como advertencia.
    const pendingRios = await this.prisma.vehicleOperationalRecord.findMany({
      where: {
        vehicleId,
        formatType: 'FORMATO_05_RIO',
        observationStatus: 'PENDIENTE',
      },
      orderBy: { performedAt: 'desc' },
      select: { id: true, observations: true, performedAt: true, severityGrade: true },
    });

    if (pendingRios.some((r) => rioBlocksVehicle(r.severityGrade))) {
      blockingReasons.push('No disponible: Formato 05 (RIO) con observación pendiente de subsanación');
    }
    const nonBlockingRios = pendingRios.filter((r) => !rioBlocksVehicle(r.severityGrade)).length;
    if (nonBlockingRios > 0) {
      warnings.push(`Advertencia: ${nonBlockingRios} observación(es) RIO leve(s) o moderada(s) pendiente(s) de subsanar`);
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
      if (fiviBlockingStartsAt(openFivi.dueDate) <= now) {
        blockingReasons.push(`No disponible: Formato 01 (FIVI) vencido desde ${formatLimaDMY(openFivi.dueDate)}`);
      }
    } else {
      const lastFivi = await this.prisma.vehicleOperationalRecord.findFirst({
        where: { vehicleId, formatType: 'FORMATO_01_FIVI' },
        orderBy: { performedAt: 'desc' },
        select: { performedAt: true },
      });
      const baseDate = lastFivi?.performedAt ?? vehicle.createdAt;
      const dueDate = computeNextFiviDueDate(baseDate);
      if (fiviBlockingStartsAt(dueDate) <= now) {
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

    // 5. SOAT / revisión técnica vencidos (18-dic-2026). Un documento FALTANTE no bloquea (solo INCOMPLETO en Flota).
    if (this.documentStatus) {
      const expired = (await this.documentStatus.findExpiredBlocking([vehicleId])).get(vehicleId) ?? [];
      for (const doc of expired) blockingReasons.push(expiredDocumentBlockingReason(doc));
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

  /**
   * Estado informativo del FIVI por vehículo (1 query): vencimiento vigente (siguiente día de FIVI tras el último
   * registro, 16:00 Lima) y estado AL_DIA / VENCE_HOY / VENCIDO / SIN_REGISTRO. VENCIDO coincide con el bloqueo de
   * checkAvailability (desde las 16:00 del día de vencimiento).
   */
  async getFiviStatusBatch(vehicleIds: string[]): Promise<Map<string, { fiviDueAt: string | null; fiviStatus: FiviStatus }>> {
    const result = new Map<string, { fiviDueAt: string | null; fiviStatus: FiviStatus }>();
    const uniqueIds = Array.from(new Set(vehicleIds ?? []));
    if (uniqueIds.length === 0) return result;
    const now = this.clock.now();
    const records = await this.prisma.vehicleOperationalRecord.findMany({
      where: { vehicleId: { in: uniqueIds }, formatType: 'FORMATO_01_FIVI' },
      orderBy: { performedAt: 'desc' },
      select: { vehicleId: true, performedAt: true },
    });
    const lastByVehicle = new Map<string, Date>();
    for (const r of records) {
      if (!lastByVehicle.has(r.vehicleId)) lastByVehicle.set(r.vehicleId, r.performedAt);
    }
    for (const id of uniqueIds) {
      const { fiviDueAt, fiviStatus } = computeFiviStatus(lastByVehicle.get(id) ?? null, now);
      result.set(id, { fiviDueAt: fiviDueAt ? fiviDueAt.toISOString() : null, fiviStatus });
    }
    return result;
  }

  /** API-1 / A6: lista los ítems RIO pendientes de un vehículo para mostrar en el modal de bloqueo de entrega. */
  async listPendingRioItems(vehicleId: string): Promise<PendingRioItem[]> {
    const rows = await this.prisma.vehicleOperationalRecord.findMany({
      where: {
        vehicleId,
        formatType: 'FORMATO_05_RIO',
        observationStatus: 'PENDIENTE',
      },
      orderBy: { performedAt: 'desc' },
      select: {
        id: true,
        observations: true,
        performedAt: true,
        sourceFormatType: true,
        sourceZone: true,
        severityGrade: true,
        data: true,
      },
    });
    return rows.map((r) => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        sourceFormatType: r.sourceFormatType ?? null,
        sourceZone: r.sourceZone ?? null,
        sourceItem: typeof d.sourceItem === 'string' ? d.sourceItem : null,
        observations: r.observations ?? null,
        severityGrade: r.severityGrade ?? null,
        performedAt: r.performedAt ? r.performedAt.toISOString() : null,
      };
    });
  }

  /**
   * Evaluación de disponibilidad operativa por lote (batching sin N+1 queries).
   * Ejecuta un número fijo de consultas (5 queries) independientemente del número de vehículos.
   */
  async checkAvailabilityBatch(vehicleIds: string[]): Promise<Map<string, VehicleAvailabilityCheck>> {
    const resultMap = new Map<string, VehicleAvailabilityCheck>();
    if (!vehicleIds || vehicleIds.length === 0) {
      return resultMap;
    }

    const uniqueIds = Array.from(new Set(vehicleIds));
    const now = this.clock.now();

    // 1. Consultar vehículos en lote (1 query)
    const vehicles = await this.prisma.vehicle.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        createdAt: true,
        status: true,
      },
    });
    const vehiclesById = new Map<string, { id: string; createdAt: Date; status: string }>();
    for (const v of vehicles) {
      vehiclesById.set(v.id, v);
    }

    // Identificar vehículos no encontrados
    for (const id of uniqueIds) {
      if (!vehiclesById.has(id)) {
        resultMap.set(id, {
          available: false,
          blockingReasons: ['Vehículo no encontrado.'],
          warnings: [],
          primaryMessage: 'Vehículo no encontrado.',
        });
      }
    }

    const existingVehicleIds = vehicles.map((v) => v.id);
    if (existingVehicleIds.length === 0) {
      return resultMap;
    }

    // 2. Incidencias activas (GRAVE / LEVE) en alquileres de estos vehículos (1 query)
    const activeIncidents = await this.prisma.incident.findMany({
      where: {
        rental: { vehicleId: { in: existingVehicleIds } },
        status: { in: ['ABIERTA', 'VIA_LEGAL'] },
      },
      select: {
        id: true,
        severity: true,
        status: true,
        description: true,
        rental: {
          select: { vehicleId: true },
        },
      },
    });
    const incidentsByVehicle = new Map<string, Array<{ id: string; severity: string; status: string; description: string }>>();
    for (const inc of activeIncidents) {
      const vId = inc.rental?.vehicleId;
      if (vId) {
        let list = incidentsByVehicle.get(vId);
        if (!list) {
          list = [];
          incidentsByVehicle.set(vId, list);
        }
        list.push({
          id: inc.id,
          severity: inc.severity,
          status: inc.status,
          description: inc.description,
        });
      }
    }

    // 3. Formato 05 (RIO) con observación pendiente de subsanación (1 query)
    const pendingRioRecords = await this.prisma.vehicleOperationalRecord.findMany({
      where: {
        vehicleId: { in: existingVehicleIds },
        formatType: 'FORMATO_05_RIO',
        observationStatus: 'PENDIENTE',
      },
      select: { vehicleId: true, severityGrade: true },
    });
    const pendingRioVehicleIds = new Set(pendingRioRecords.filter((r) => rioBlocksVehicle(r.severityGrade)).map((r) => r.vehicleId));
    const nonBlockingRioCount = new Map<string, number>();
    for (const r of pendingRioRecords) {
      if (!rioBlocksVehicle(r.severityGrade)) {
        nonBlockingRioCount.set(r.vehicleId, (nonBlockingRioCount.get(r.vehicleId) ?? 0) + 1);
      }
    }

    // 4. Recordatorios abiertos de Formato 01 (FIVI) y Formato 03 (FITVM) (1 query)
    const openReminders = await this.prisma.vehicleFormatReminder.findMany({
      where: {
        vehicleId: { in: existingVehicleIds },
        formatType: { in: ['FORMATO_01_FIVI', 'FORMATO_03_FITVM'] },
        status: { in: ['PENDING', 'OVERDUE'] },
      },
      orderBy: { dueDate: 'asc' },
      select: { vehicleId: true, formatType: true, dueDate: true },
    });
    const openFiviByVehicle = new Map<string, Date>();
    const openFitvmByVehicle = new Map<string, Date>();
    for (const rem of openReminders) {
      if (rem.formatType === 'FORMATO_01_FIVI') {
        if (!openFiviByVehicle.has(rem.vehicleId)) {
          openFiviByVehicle.set(rem.vehicleId, rem.dueDate);
        }
      } else if (rem.formatType === 'FORMATO_03_FITVM') {
        if (!openFitvmByVehicle.has(rem.vehicleId)) {
          openFitvmByVehicle.set(rem.vehicleId, rem.dueDate);
        }
      }
    }

    // 5. Últimos formatos realizados para vehículos que no tienen recordatorio abierto (1 query)
    const pastRecords = await this.prisma.vehicleOperationalRecord.findMany({
      where: {
        vehicleId: { in: existingVehicleIds },
        formatType: { in: ['FORMATO_01_FIVI', 'FORMATO_03_FITVM'] },
      },
      orderBy: { performedAt: 'desc' },
      select: { vehicleId: true, formatType: true, performedAt: true },
    });
    const lastFiviByVehicle = new Map<string, Date>();
    const lastFitvmByVehicle = new Map<string, Date>();
    for (const rec of pastRecords) {
      if (rec.formatType === 'FORMATO_01_FIVI') {
        if (!lastFiviByVehicle.has(rec.vehicleId)) {
          lastFiviByVehicle.set(rec.vehicleId, rec.performedAt);
        }
      } else if (rec.formatType === 'FORMATO_03_FITVM') {
        if (!lastFitvmByVehicle.has(rec.vehicleId)) {
          lastFitvmByVehicle.set(rec.vehicleId, rec.performedAt);
        }
      }
    }

    // 5b. SOAT / revisión técnica vencidos (1 query adicional, 18-dic-2026)
    const expiredDocsByVehicle = this.documentStatus
      ? await this.documentStatus.findExpiredBlocking(existingVehicleIds)
      : new Map();

    // 6. Ensamblar resultados por vehículo con idéntica semántica
    for (const vehicle of vehicles) {
      const blockingReasons: string[] = [];
      const warnings: string[] = [];
      let blockingIncidentId: string | undefined;

      // Incidencias
      const vIncidents = incidentsByVehicle.get(vehicle.id) ?? [];
      for (const inc of vIncidents) {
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

      // RIO
      if (pendingRioVehicleIds.has(vehicle.id)) {
        blockingReasons.push('No disponible: Formato 05 (RIO) con observación pendiente de subsanación');
      }
      const softRio = nonBlockingRioCount.get(vehicle.id) ?? 0;
      if (softRio > 0) {
        warnings.push(`Advertencia: ${softRio} observación(es) RIO leve(s) o moderada(s) pendiente(s) de subsanar`);
      }

      // FIVI (2 días)
      const fiviDueDate = openFiviByVehicle.get(vehicle.id);
      if (fiviDueDate !== undefined) {
        if (fiviBlockingStartsAt(fiviDueDate) <= now) {
          blockingReasons.push(`No disponible: Formato 01 (FIVI) vencido desde ${formatLimaDMY(fiviDueDate)}`);
        }
      } else {
        const lastFivi = lastFiviByVehicle.get(vehicle.id);
        const baseDate = lastFivi ?? vehicle.createdAt;
        const dueDate = computeNextFiviDueDate(baseDate);
        if (fiviBlockingStartsAt(dueDate) <= now) {
          if (lastFivi) {
            blockingReasons.push(`No disponible: Formato 01 (FIVI) vencido desde ${formatLimaDMY(dueDate)}`);
          } else {
            blockingReasons.push(`No disponible: Formato 01 (FIVI) sin registrar desde ${formatLimaDMY(vehicle.createdAt)}`);
          }
        }
      }

      // FITVM (30 días)
      const fitvmDueDate = openFitvmByVehicle.get(vehicle.id);
      if (fitvmDueDate !== undefined) {
        if (fitvmDueDate < now) {
          blockingReasons.push(`No disponible: Formato 03 (FITVM) vencido desde ${formatLimaDMY(fitvmDueDate)}`);
        }
      } else {
        const lastFitvm = lastFitvmByVehicle.get(vehicle.id);
        const baseDate = lastFitvm ?? vehicle.createdAt;
        const dueDate = computeReminderDueDateLima(baseDate, 30);
        if (dueDate < now) {
          if (lastFitvm) {
            blockingReasons.push(`No disponible: Formato 03 (FITVM) vencido desde ${formatLimaDMY(dueDate)}`);
          } else {
            blockingReasons.push(`No disponible: Formato 03 (FITVM) sin registrar desde ${formatLimaDMY(vehicle.createdAt)}`);
          }
        }
      }

      for (const doc of expiredDocsByVehicle.get(vehicle.id) ?? []) {
        blockingReasons.push(expiredDocumentBlockingReason(doc));
      }

      const available = blockingReasons.length === 0;
      resultMap.set(vehicle.id, {
        available,
        blockingReasons,
        warnings,
        blockingIncidentId,
        primaryMessage: blockingReasons.length > 0 ? blockingReasons.join('; ') : undefined,
      });
    }

    return resultMap;
  }
}
