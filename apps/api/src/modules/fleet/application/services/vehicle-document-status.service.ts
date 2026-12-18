import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { calendarDateToString, formatLimaDMY, limaDateStartToUtc, limaTodayString } from '../../../../common/time/lima-time';
import {
  BLOCKING_DOCUMENT_TYPES,
  VEHICLE_DOCUMENT_LABELS,
  VehicleDocumentsSummary,
  VehicleDocumentTypeValue,
  expiredDocumentMessage,
  summarizeDocumentRows,
} from '../../domain/vehicle-document';
import { VehicleDocumentExpiredError } from '../../domain/fleet-errors';

export interface ExpiredVehicleDocument {
  type: VehicleDocumentTypeValue;
  expiresAt: Date;
}

/** `@db.Date` se compara como medianoche UTC del día calendario. */
function calendarDateToDbDate(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** "No disponible: SOAT vencido el dd/mm/aaaa" (motivo operativo en Flota / alquileres). */
export function expiredDocumentBlockingReason(doc: ExpiredVehicleDocument): string {
  return `No disponible: ${VEHICLE_DOCUMENT_LABELS[doc.type]} vencido el ${formatLimaDMY(
    limaDateStartToUtc(calendarDateToString(doc.expiresAt)),
  )}`;
}

/**
 * Estado de los documentos del vehículo (tarjeta de propiedad, SOAT, revisión técnica) según la fecha de HOY en Lima.
 *
 * DECISIÓN (18-dic-2026): solo un SOAT o una revisión técnica VENCIDOS (hoy-Lima > fecha de vencimiento) bloquean la
 * entrega y la creación del alquiler. Un documento FALTANTE (aún no cargado) NO bloquea: producción todavía no tiene los
 * documentos cargados y bloquearía todos los alquileres. Solo se muestra como INCOMPLETO.
 */
@Injectable()
export class VehicleDocumentStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
  ) {}

  todayLima(): string {
    return limaTodayString(this.clock.now());
  }

  /** Resumen `documentsStatus` por vehículo (1 consulta para toda la página). */
  async summaryByVehicle(vehicleIds: string[]): Promise<Map<string, VehicleDocumentsSummary>> {
    const result = new Map<string, VehicleDocumentsSummary>();
    const ids = Array.from(new Set(vehicleIds));
    if (ids.length === 0) return result;
    const rows = await this.prisma.vehicleDocument.findMany({
      where: { vehicleId: { in: ids } },
      select: { vehicleId: true, type: true, expiresAt: true },
    });
    const today = this.todayLima();
    const byVehicle = new Map<string, Array<{ type: string; expiresAt: Date | null }>>();
    for (const row of rows) {
      const list = byVehicle.get(row.vehicleId) ?? [];
      list.push({ type: row.type, expiresAt: row.expiresAt });
      byVehicle.set(row.vehicleId, list);
    }
    for (const id of ids) {
      result.set(id, summarizeDocumentRows(byVehicle.get(id) ?? [], today));
    }
    return result;
  }

  /** SOAT / revisión técnica vencidos por vehículo (solo los que bloquean). */
  async findExpiredBlocking(vehicleIds: string[]): Promise<Map<string, ExpiredVehicleDocument[]>> {
    const result = new Map<string, ExpiredVehicleDocument[]>();
    const ids = Array.from(new Set(vehicleIds));
    if (ids.length === 0) return result;
    const rows = await this.prisma.vehicleDocument.findMany({
      where: {
        vehicleId: { in: ids },
        type: { in: [...BLOCKING_DOCUMENT_TYPES] },
        expiresAt: { lt: calendarDateToDbDate(this.todayLima()) },
      },
      orderBy: { expiresAt: 'asc' },
      select: { vehicleId: true, type: true, expiresAt: true },
    });
    for (const row of rows) {
      if (!row.expiresAt) continue;
      const list = result.get(row.vehicleId) ?? [];
      list.push({ type: row.type as VehicleDocumentTypeValue, expiresAt: row.expiresAt });
      result.set(row.vehicleId, list);
    }
    return result;
  }

  /** Bloqueo de entrega: lanza 422 VEHICLE_DOCUMENT_EXPIRED si el SOAT o la revisión técnica están vencidos. */
  async assertNoExpiredBlocking(vehicleId: string): Promise<void> {
    const expired = (await this.findExpiredBlocking([vehicleId])).get(vehicleId) ?? [];
    if (expired.length === 0) return;
    throw new VehicleDocumentExpiredError(
      expired.map((doc) => expiredDocumentMessage(doc.type, doc.expiresAt)).join('. '),
      {
        vehicleId,
        documents: expired.map((doc) => ({ type: doc.type, expiresAt: calendarDateToString(doc.expiresAt) })),
      },
    );
  }
}
