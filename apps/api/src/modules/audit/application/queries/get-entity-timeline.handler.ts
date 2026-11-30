import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../services/user-actor-name-resolver.service';

export interface TimelineItem {
  id: string;
  action: string;
  rawAction: string;
  actorUserId: string | null;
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

    // 1. Obtener eventos de auditoría para la entidad
    let rawEvents: any[];
    let returnRecord: any = null;

    if (query.entityType === 'return') {
      returnRecord = await this.prisma.rentalReturn.findUnique({
        where: { id: query.entityId },
        select: { rentalId: true, createdAt: true, closedAt: true, receivedAt: true, status: true },
      });
      rawEvents = await this.prisma.auditEvent.findMany({
        where: {
          organizationId: query.organizationId,
          OR: [
            { entityType: 'return', entityId: query.entityId },
            ...(returnRecord?.rentalId ? [{ entityType: 'rental', entityId: returnRecord.rentalId, action: { startsWith: 'RETURN_' } }] : []),
          ],
        },
        orderBy: { createdAt: 'asc' },
      });
    } else {
      rawEvents = await this.prisma.auditEvent.findMany({
        where: {
          organizationId: query.organizationId,
          entityType: query.entityType,
          entityId: query.entityId,
        },
        orderBy: { createdAt: 'asc' },
      });
    }

    const total = rawEvents.length;
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 100;
    const pagedEvents = rawEvents.slice(offset, offset + limit);

    // 2. Resolver nombres de actores
    const actorIds = pagedEvents.map((e) => e.actorUserId).filter(Boolean) as string[];
    const namesMap = await this.nameResolver.resolveNames(actorIds, query.companyId);

    // 3. Obtener tiempos del proceso según el tipo de entidad
    let startedAt: Date | null = null;
    let completedAt: Date | null = null;

    if (query.entityType === 'rental') {
      const rental = await this.prisma.rental.findUnique({
        where: { id: query.entityId },
        select: { createdAt: true, status: true, updatedAt: true },
      });
      if (rental) {
        startedAt = rental.createdAt;
        if (rental.status === 'ACTIVE') {
          const deliveryEvent = rawEvents.find((e) => e.action === 'DELIVERY_COMPLETED');
          completedAt = deliveryEvent ? deliveryEvent.createdAt : rental.updatedAt;
        }
      }
    } else if (query.entityType === 'return') {
      if (returnRecord) {
        startedAt = returnRecord.createdAt ?? returnRecord.receivedAt;
        completedAt = returnRecord.closedAt;
      }
    } else if (query.entityType === 'inquiry') {
      const inq = await this.prisma.inquiry.findUnique({
        where: { id: query.entityId },
        select: {
          createdAt: true,
          quickCompletedAt: true,
          status: true,
          quotations: { select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        },
      });
      if (inq) {
        startedAt = inq.createdAt;
        if (inq.quotations.length > 0) {
          completedAt = inq.quotations[0].createdAt;
        } else if (inq.quickCompletedAt) {
          completedAt = inq.quickCompletedAt;
        } else if (inq.status === 'CONVERTIDA' || inq.status === 'CERRADA_SIN_CONVERSION') {
          const closeEvent = rawEvents.find((e) => e.action === 'INQUIRY_CLOSED' || e.action.startsWith('CONVERT_TO'));
          completedAt = closeEvent ? closeEvent.createdAt : null;
        }
      }
    } else if (query.entityType === 'reservation') {
      const res = await this.prisma.reservation.findUnique({
        where: { id: query.entityId },
        select: { createdAt: true, confirmedAt: true },
      });
      if (res) {
        startedAt = res.createdAt;
        completedAt = res.confirmedAt;
      }
    }

    let durationMinutes: number | null = null;
    if (startedAt && completedAt) {
      durationMinutes = Math.round((completedAt.getTime() - startedAt.getTime()) / 60000);
    }

    const items: TimelineItem[] = pagedEvents.map((e) => ({
      id: e.id,
      action: getActionDescription(e.action),
      rawAction: e.action,
      actorUserId: e.actorUserId,
      actorName: e.actorUserId ? namesMap.get(e.actorUserId) || `Usuario ${e.actorUserId.slice(0, 8)}` : 'Sistema',
      occurredAt: e.createdAt.toISOString(),
      details: (e.changes as Record<string, unknown> | null) ?? null,
    }));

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
