import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../services/user-actor-name-resolver.service';

export interface TimelineItem {
  id: string;
  action: string;
  rawAction: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorName: string | null;
  occurredAt: string;
  details?: Record<string, unknown> | null;
}

export interface EntityTimelineResponse {
  entityType: string;
  entityId: string;
  total: number;
  startedAt: string | null;
  completedAt: string | null;
  durationMinutes: number | null;
  items: TimelineItem[];
}

export interface GetEntityTimelineQuery {
  organizationId: string;
  companyId: string;
  branchId: string;
  firebaseUid: string;
  roleId: string;
  entityType: 'inquiry' | 'reservation' | 'rental' | 'return';
  entityId: string;
  limit?: number;
  offset?: number;
}

const ACTION_DESCRIPTIONS: Record<string, string> = {
  // Consultas
  INQUIRY_CREATED: 'Consulta registrada',
  INQUIRY_REGISTERED: 'Consulta registrada',
  INQUIRY_UPDATED: 'Consulta actualizada',
  INQUIRY_QUOTED: 'Cotización emitida',
  INQUIRY_CLOSED: 'Consulta cerrada',
  CONVERT_TO_RESERVATION: 'Convertida a reserva',
  CONVERT_TO_RENTAL: 'Convertida a alquiler',

  // Reservas
  RESERVATION_CREATED: 'Reserva creada',
  RESERVATION_PAYMENT_REGISTERED: 'Pago de reserva registrado',
  RESERVATION_DOCUMENTS_REGISTERED: 'Documentos de reserva registrados',
  RESERVATION_CONFIRMED: 'Reserva confirmada',
  RESERVATION_CANCELLED: 'Reserva cancelada',
  RESERVATION_SALE_FLAGGED: 'Vehículo marcado como vendido',
  RESERVATION_SALE_RESOLVED: 'Venta resuelta',
  RESERVATION_REMINDER_REGISTERED: 'Recordatorio de reserva enviado',
  RESERVATION_HOLD_EXTENDED: 'Bloqueo temporal ampliado',
  RESERVATION_HOLD_EXPIRED: 'Bloqueo temporal vencido (vehículo liberado)',

  // Alquileres
  RENTAL_CREATED: 'Alquiler creado',
  DOCUMENTS_VALIDATED: 'Validación de documentos aprobada',
  ALCOHOL_TEST_REGISTERED: 'Prueba de alcoholímetro registrada',
  NOTARY_EVALUATION_RECORDED: 'Evaluación notarial registrada',
  NOTARY_EXCEPTION_APPROVED: 'Excepción notarial aprobada',
  CONTRACT_FORMALIZED: 'Contrato formalizado y pagos registrados',
  CONTRACT_PRINTED: 'Número de contrato correlativo emitido/impreso',
  CONTRACT_VOIDED: 'Número de contrato físico anulado',
  CONTRACT_NUMBER_VOIDED: 'Número de contrato físico anulado',
  CONTRACTING_REOPENED: 'Reapertura de contratación autorizada por Gerencia',
  DELIVERY_COMPLETED: 'Vehículo entregado al cliente',
  RENTAL_CANCELLED: 'Alquiler cancelado',
  PAYMENT_REGISTERED: 'Pago registrado',
  EXTENSION_REQUESTED: 'Ampliación solicitada',
  EXTENSION_AUTHORIZED: 'Ampliación autorizada',
  EXTENSION_REJECTED: 'Ampliación rechazada',
  EXTENSION_BREACH_REPORTED: 'Falta grave de ampliación reportada',

  // Devoluciones
  RETURN_CREATED: 'Recepción provisional de vehículo registrada',
  RETURN_PROVISIONAL_RECEIVED: 'Recepción provisional de vehículo registrada',
  RETURN_INSPECTION_COMPLETED: 'Inspección de devolución completada',
  RETURN_FINANCIAL_CLOSED: 'Cierre financiero de devolución completado',
  RETURN_CLOSED: 'Devolución cerrada',
  RETURN_DAMAGE_RECORDED: 'Daño registrado en devolución',
  RETURN_FUEL_PENALTY_REGISTERED: 'Penalidad de combustible registrada',
  RETURN_LATE_CHARGE_REGISTERED: 'Cargo por retraso registrado',
  RETURN_ZONE_MARKED: 'Zona marcada en inspección',

  // Sesiones de uso
  SESSION_STARTED: 'Inicio de sesión en el sistema',
};

export function getActionDescription(rawAction: string): string {
  if (ACTION_DESCRIPTIONS[rawAction]) {
    return ACTION_DESCRIPTIONS[rawAction];
  }
  return rawAction
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^([a-z])/, (m) => m.toUpperCase());
}

@Injectable()
export class GetEntityTimelineHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly nameResolver: UserActorNameResolverService,
  ) {}

  async execute(query: GetEntityTimelineQuery): Promise<EntityTimelineResponse> {
    const scope = { companyId: query.companyId, branchId: query.branchId };
    await this.matrixAuth.assertAllowed(query.organizationId, query.roleId, 'AUDIT', 'VIEW_ACTORS', scope);

    // 1. Validar existencia y pertenencia a la empresa operativa autorizada (Punto 4)
    let startedAt: Date | null = null;
    let completedAt: Date | null = null;
    let returnRecord: { rentalId: string; createdAt: Date; closedAt: Date | null; receivedAt: Date | null; status: string } | null = null;

    if (query.entityType === 'rental') {
      const rental = await this.prisma.rental.findFirst({
        where: { id: query.entityId, operatingCompanyId: query.companyId },
        select: { createdAt: true, status: true, updatedAt: true },
      });
      if (!rental) {
        throw new NotFoundException(`Alquiler ${query.entityId} no encontrado o no pertenece a la empresa autorizada.`);
      }
      startedAt = rental.createdAt;
      if (rental.status === 'ACTIVE') {
        const deliveryEvent = await this.prisma.auditEvent.findFirst({
          where: { organizationId: query.organizationId, entityType: 'rental', entityId: query.entityId, action: 'DELIVERY_COMPLETED' },
          select: { createdAt: true },
        });
        completedAt = deliveryEvent ? deliveryEvent.createdAt : rental.updatedAt;
      }
    } else if (query.entityType === 'return') {
      const rec = await this.prisma.rentalReturn.findFirst({
        where: { id: query.entityId, operatingCompanyId: query.companyId },
        select: { rentalId: true, createdAt: true, closedAt: true, receivedAt: true, status: true },
      });
      if (!rec) {
        throw new NotFoundException(`Devolución ${query.entityId} no encontrada o no pertenece a la empresa autorizada.`);
      }
      returnRecord = rec;
      startedAt = rec.createdAt ?? rec.receivedAt;
      completedAt = rec.closedAt;
    } else if (query.entityType === 'inquiry') {
      const inq = await this.prisma.inquiry.findFirst({
        where: { id: query.entityId, operatingCompanyId: query.companyId },
        select: {
          createdAt: true,
          quickCompletedAt: true,
          status: true,
          quotations: { select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        },
      });
      if (!inq) {
        throw new NotFoundException(`Consulta ${query.entityId} no encontrada o no pertenece a la empresa autorizada.`);
      }
      startedAt = inq.createdAt;
      if (inq.quotations.length > 0) {
        completedAt = inq.quotations[0].createdAt;
      } else if (inq.quickCompletedAt) {
        completedAt = inq.quickCompletedAt;
      } else if (inq.status === 'CONVERTIDA' || inq.status === 'CERRADA_SIN_CONVERSION') {
        const closeEvent = await this.prisma.auditEvent.findFirst({
          where: {
            organizationId: query.organizationId,
            entityType: 'inquiry',
            entityId: query.entityId,
            action: { in: ['INQUIRY_CLOSED', 'CONVERT_TO_RESERVATION', 'CONVERT_TO_RENTAL'] },
          },
          select: { createdAt: true },
        });
        completedAt = closeEvent ? closeEvent.createdAt : null;
      }
    } else if (query.entityType === 'reservation') {
      const res = await this.prisma.reservation.findFirst({
        where: { id: query.entityId, operatingCompanyId: query.companyId },
        select: { createdAt: true, confirmedAt: true },
      });
      if (!res) {
        throw new NotFoundException(`Reserva ${query.entityId} no encontrada o no pertenece a la empresa autorizada.`);
      }
      startedAt = res.createdAt;
      completedAt = res.confirmedAt;
      // 2026-12-04: si el bloqueo temporal de este borrador venció y aún no corrió el barrido,
      // registrar RESERVATION_HOLD_EXPIRED de forma idempotente para que figure en la línea de tiempo.
      if (typeof this.prisma.reservationVehicleHold?.findUnique === 'function') {
        try {
          const now = new Date();
          const hold = await this.prisma.reservationVehicleHold.findUnique({
            where: { reservationId: query.entityId },
            select: {
              id: true,
              organizationId: true,
              operatingCompanyId: true,
              vehicleId: true,
              channel: true,
              expiresAt: true,
            },
          });
          if (
            hold &&
            hold.organizationId === query.organizationId &&
            hold.operatingCompanyId === query.companyId &&
            hold.expiresAt.getTime() <= now.getTime()
          ) {
            await this.prisma.reservationVehicleHold.deleteMany({ where: { id: hold.id } });
            const updated =
              typeof this.prisma.reservation?.updateMany === 'function'
                ? await this.prisma.reservation.updateMany({
                    where: {
                      id: query.entityId,
                      status: 'DRAFT',
                      paymentValidatedAt: null,
                      holdExpiredAt: null,
                    },
                    data: { holdExpiredAt: hold.expiresAt },
                  })
                : { count: 1 };
            if (updated.count > 0 && typeof this.prisma.auditEvent?.create === 'function') {
              await this.prisma.auditEvent.create({
                data: {
                  organizationId: query.organizationId,
                  actorUserId: null,
                  entityType: 'reservation',
                  entityId: query.entityId,
                  action: 'RESERVATION_HOLD_EXPIRED',
                  changes: {
                    vehicleId: hold.vehicleId,
                    holdChannel: hold.channel,
                    holdExpiredAt: hold.expiresAt.toISOString(),
                    detectedAt: now.toISOString(),
                    reason: 'HOLD_EXPIRED',
                  },
                },
              });
            }
          }
        } catch {
          // no bloqueante al leer la línea de tiempo
        }
      }
    }

    // 2. Obtener eventos de auditoría paginados con take/skip y count en base de datos (Punto 3)
    const whereAudit = {
      organizationId: query.organizationId,
      ...(query.entityType === 'return'
        ? {
            OR: [
              { entityType: 'return', entityId: query.entityId },
              ...(returnRecord?.rentalId ? [{ entityType: 'rental', entityId: returnRecord.rentalId, action: { startsWith: 'RETURN_' } }] : []),
            ],
          }
        : {
            entityType: query.entityType,
            entityId: query.entityId,
          }),
    };

    const offset = query.offset ?? 0;
    const limit = query.limit ?? 100;

    const [total, pagedEvents] = await Promise.all([
      this.prisma.auditEvent.count({ where: whereAudit }),
      this.prisma.auditEvent.findMany({
        where: whereAudit,
        orderBy: { createdAt: 'asc' },
        skip: offset,
        take: limit,
      }),
    ]);

    // 3. Resolver correo y nombre de actores
    const actorIds = pagedEvents.map((e) => e.actorUserId).filter(Boolean) as string[];
    const actorsMap =
      typeof this.nameResolver.resolveActors === 'function'
        ? await this.nameResolver.resolveActors(actorIds, query.companyId)
        : new Map(
            Array.from((await this.nameResolver.resolveNames(actorIds, query.companyId)).entries()).map(
              ([uid, nombre]) => [uid, { correo: nombre.includes('@') ? nombre : null, nombre }],
            ),
          );

    let durationMinutes: number | null = null;
    if (startedAt && completedAt) {
      durationMinutes = Math.round((completedAt.getTime() - startedAt.getTime()) / 60000);
    }

    const items: TimelineItem[] = pagedEvents.map((e) => {
      const actor = e.actorUserId ? actorsMap.get(e.actorUserId) : null;
      return {
        id: e.id,
        action: getActionDescription(e.action),
        rawAction: e.action,
        actorUserId: e.actorUserId,
        actorEmail: e.actorUserId ? (actor?.correo ?? null) : null,
        actorName: e.actorUserId ? (actor?.nombre ?? UNKNOWN_ACTOR_LABEL) : 'Sistema',
        occurredAt: e.createdAt.toISOString(),
        details: (e.changes as Record<string, unknown> | null) ?? null,
      };
    });

    return {
      entityType: query.entityType,
      entityId: query.entityId,
      total,
      startedAt: startedAt ? startedAt.toISOString() : null,
      completedAt: completedAt ? completedAt.toISOString() : null,
      durationMinutes,
      items,
    };
  }
}
