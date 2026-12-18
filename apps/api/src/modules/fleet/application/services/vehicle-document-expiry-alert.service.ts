import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { calendarDateToString, limaTodayString } from '../../../../common/time/lima-time';
import {
  DOCUMENT_ALERT_THRESHOLD_DAYS,
  DOCUMENT_EXPIRY_WARNING_DAYS,
  VEHICLE_DOCUMENT_LABELS,
  VehicleDocumentTypeValue,
  calendarDaysBetween,
} from '../../domain/vehicle-document';

export const VEHICLE_DOCUMENT_ALERT_ROLES = ['GERENCIA'] as const;
export const VEHICLE_DOCUMENT_ALERT_NOTIFICATION_TYPE = 'VEHICLE_DOCUMENT_EXPIRING';

export interface VehicleDocumentExpiryAlertSummary {
  alertsCreated: number;
}

/**
 * Umbral (30, 15, 7 o 0 días) que corresponde a un documento al que le faltan `daysToExpire` días.
 * Es el menor umbral que todavía no se ha superado: 16–30 -> 30, 8–15 -> 15, 1–7 -> 7, 0 -> 0 (vence hoy).
 * Si el sistema no corrió un día exacto, el aviso del umbral se emite igualmente en la siguiente pasada (una sola vez).
 * Vencidos (negativo) o con más de 30 días -> null.
 */
export function alertThresholdFor(daysToExpire: number): number | null {
  if (daysToExpire < 0 || daysToExpire > DOCUMENT_EXPIRY_WARNING_DAYS) return null;
  const ascending = [...DOCUMENT_ALERT_THRESHOLD_DAYS].sort((a, b) => a - b);
  return ascending.find((threshold) => daysToExpire <= threshold) ?? null;
}

/**
 * Avisos de campana a Gerencia por vencimiento de SOAT / revisión técnica / tarjeta con fecha (30, 15, 7 días y el día
 * que vence). Idempotente: `sourceEventId` único por documento, fecha de vencimiento, umbral y destinatario (si se renueva
 * el documento con otra fecha, vuelve a avisar para el nuevo vencimiento).
 */
@Injectable()
export class VehicleDocumentExpiryAlertService {
  private readonly logger = new Logger(VehicleDocumentExpiryAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
  ) {}

  async run(): Promise<VehicleDocumentExpiryAlertSummary> {
    const now = this.clock.now();
    const summary: VehicleDocumentExpiryAlertSummary = { alertsCreated: 0 };
    const today = limaTodayString(now);
    const todayDate = new Date(`${today}T00:00:00.000Z`);
    const limitDate = new Date(todayDate.getTime() + DOCUMENT_EXPIRY_WARNING_DAYS * 86_400_000);

    const documents = await this.prisma.vehicleDocument.findMany({
      where: {
        expiresAt: { gte: todayDate, lte: limitDate },
        vehicle: { status: { in: ['AVAILABLE', 'RENTED', 'MAINTENANCE'] } },
      },
      select: {
        id: true,
        type: true,
        expiresAt: true,
        organizationId: true,
        operatingCompanyId: true,
        vehicle: { select: { plate: true } },
      },
    });
    if (documents.length === 0) return summary;

    const recipientsByCompany = new Map<string, Array<{ firebaseUid: string; branchId: string }>>();
    const recipientsFor = async (organizationId: string, companyId: string) => {
      const key = `${organizationId}:${companyId}`;
      const cached = recipientsByCompany.get(key);
      if (cached) return cached;
      const assignments = await this.prisma.userCompanyAssignment.findMany({
        where: {
          organizationId,
          companyId,
          active: true,
          validFrom: { lte: now },
          OR: [{ validUntil: null }, { validUntil: { gte: now } }],
          roleRecord: { key: { in: [...VEHICLE_DOCUMENT_ALERT_ROLES] } },
        },
        select: { firebaseUid: true, branchId: true },
      });
      // Un aviso por persona (aunque tenga varias sedes asignadas).
      const byUid = new Map<string, { firebaseUid: string; branchId: string }>();
      for (const a of assignments) {
        if (a.branchId && !byUid.has(a.firebaseUid)) byUid.set(a.firebaseUid, { firebaseUid: a.firebaseUid, branchId: a.branchId });
      }
      const list = [...byUid.values()];
      recipientsByCompany.set(key, list);
      return list;
    };

    for (const doc of documents) {
      if (!doc.expiresAt) continue;
      const expiresYmd = calendarDateToString(doc.expiresAt);
      const days = calendarDaysBetween(today, expiresYmd);
      const threshold = alertThresholdFor(days);
      if (threshold === null) continue;

      const recipients = await recipientsFor(doc.organizationId, doc.operatingCompanyId);
      if (recipients.length === 0) continue;

      const label = VEHICLE_DOCUMENT_LABELS[doc.type as VehicleDocumentTypeValue] ?? doc.type;
      const [y, m, d] = expiresYmd.split('-');
      const plate = doc.vehicle?.plate ?? 'sin placa';
      const when = days === 0 ? 'vence HOY' : days === 1 ? 'vence mañana' : `vence en ${days} días`;
      const title = `${label} del vehículo ${plate} ${when} (${d}/${m}/${y}). Renuévalo y sube el nuevo documento en Flota.`;

      const result = await this.prisma.notificationReadModel.createMany({
        data: recipients.map((r) => ({
          organizationId: doc.organizationId,
          companyId: doc.operatingCompanyId,
          branchId: r.branchId,
          recipientFirebaseUid: r.firebaseUid,
          notificationType: VEHICLE_DOCUMENT_ALERT_NOTIFICATION_TYPE,
          isEscalated: threshold <= 7,
          title,
          deepLink: '/flota',
          sourceEventId: `vehicle-doc-expiry:${doc.id}:${expiresYmd}:${threshold}:${r.firebaseUid}`,
        })),
        skipDuplicates: true,
      });
      summary.alertsCreated += result.count;
    }

    if (summary.alertsCreated > 0) {
      this.logger.log(`Avisos de vencimiento de documentos de vehículos: ${summary.alertsCreated} emitidos.`);
    }
    return summary;
  }
}
