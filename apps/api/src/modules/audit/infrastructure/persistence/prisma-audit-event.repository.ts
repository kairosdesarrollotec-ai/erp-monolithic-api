import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  AuditEventRepositoryPort,
  RecordLoginAttemptInput,
  RecordWorkContextSelectionInput,
  RecordReservationEventInput,
  RecordInquiryEventInput,
  RecordAdminEventInput,
  RecordRentalEventInput,
  RecordFleetEventInput,
  RecordIncidentEventInput,
  RecordRecruitmentEventInput,
  RecordHrAdministrationEventInput,
  RecordPaymentEventInput,
  RecordExpenseEventInput,
  RecordEvidenceDeletionEventInput,
} from '../../application/ports/audit-event-repository.port';
import {
  AuditEventQueryPort,
  AuditEventRecord,
  ListAuditEventsFilter,
} from '../../application/ports/audit-event-query.port';

/**
 * O-35: Sanea URLs firmadas, tokens y parámetros sensibles en los eventos de auditoría.
 * Si cualquier valor contiene una URL con parámetros de firma (X-Goog-Signature, X-Goog-Algorithm, etc.)
 * o tokens (token=), se elimina el query string o se redacta el token para conservar sólo la ruta limpia.
 */
export function sanitizeAuditValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.includes('X-Goog-Signature') || value.includes('X-Goog-Algorithm') || value.includes('token=')) {
      const qIdx = value.indexOf('?');
      if (qIdx !== -1) {
        return value.substring(0, qIdx);
      }
      return value.replace(/token=[^&\s]+/g, 'token=[REDACTED]');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeAuditValue);
  }
  if (typeof value === 'object') {
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      sanitized[key] = sanitizeAuditValue(val);
    }
    return sanitized;
  }
  return value;
}

@Injectable()
export class PrismaAuditEventRepository implements AuditEventRepositoryPort, AuditEventQueryPort {
  constructor(private readonly prisma: PrismaService) {}

  private prepareChanges(changes: unknown): Prisma.InputJsonValue {
    return (sanitizeAuditValue(changes) ?? {}) as Prisma.InputJsonValue;
  }

  async recordLoginAttempt(input: RecordLoginAttemptInput): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        organizationId: input.organizationId ?? 'UNKNOWN',
        actorUserId: input.actorUserId,
        entityType: 'auth',
        entityId: input.email,
        action: 'LOGIN_ATTEMPT',
        changes: this.prepareChanges({ outcome: input.outcome, reason: input.reason }),
      },
    });
  }

  async recordWorkContextSelection(
    input: RecordWorkContextSelectionInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.firebaseUid,
        entityType: 'work_context',
        entityId: input.firebaseUid,
        action: 'WORK_CONTEXT_SELECTED',
        changes: this.prepareChanges({ companyId: input.companyId, branchId: input.branchId }),
      },
    });
  }

  async recordReservationEvent(
    input: RecordReservationEventInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: 'reservation',
        entityId: input.reservationId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordInquiryEvent(input: RecordInquiryEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    // La escritura participa de la transaccion del llamador: usar `this.prisma` aqui abria una segunda
    // conexion mientras la transaccion retenia la suya y, con un pool pequeno, el cierre o la reserva de
    // una consulta esperaba hasta agotar el tiempo del pool y respondia 500 (hallazgo de produccion).
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId ?? null,
        entityType: 'inquiry',
        entityId: input.inquiryId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordAdminEvent(input: RecordAdminEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: input.entityType ?? 'admin_user_assignment',
        entityId: input.entityId ?? input.targetFirebaseUid,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordRentalEvent(input: RecordRentalEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: 'rental',
        entityId: input.rentalId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordFleetEvent(input: RecordFleetEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: 'vehicle',
        entityId: input.vehicleId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordIncidentEvent(input: RecordIncidentEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: 'incident',
        entityId: input.incidentId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordRecruitmentEvent(input: RecordRecruitmentEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordHrAdministrationEvent(input: RecordHrAdministrationEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordEvidenceDeletionEvent(input: RecordEvidenceDeletionEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: 'evidence_deletion_request',
        entityId: input.requestId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordPaymentEvent(input: RecordPaymentEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: 'rental_deposit',
        entityId: input.depositId,
        action: input.action,
        changes: this.prepareChanges(input.changes),
      },
    });
  }

  async recordExpenseEvent(input: RecordExpenseEventInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        entityType: input.entityType ?? 'expense',
        entityId: input.entityId,
        action: input.action,
        changes: input.changes as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * ADM-04 - lectura de audit_events con filtros opcionales (actor,
   * tipo de entidad, rango de fechas). Orden mas reciente primero (la
   * pantalla de auditoria muestra el historial mas nuevo arriba).
   */
  async listEvents(filter: ListAuditEventsFilter): Promise<AuditEventRecord[]> {
    const events = await this.prisma.auditEvent.findMany({
      where: {
        organizationId: filter.organizationId,
        ...(filter.actorUserId ? { actorUserId: filter.actorUserId } : {}),
        ...(filter.entityType ? { entityType: filter.entityType } : {}),
        ...(filter.dateFrom || filter.dateTo
          ? {
              createdAt: {
                ...(filter.dateFrom ? { gte: filter.dateFrom } : {}),
                ...(filter.dateTo ? { lte: filter.dateTo } : {}),
              },
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: filter.limit ?? 100,
    });

    return events.map((event) => ({
      id: event.id,
      organizationId: event.organizationId,
      actorUserId: event.actorUserId,
      entityType: event.entityType,
      entityId: event.entityId,
      action: event.action,
      changes: (sanitizeAuditValue(event.changes) as Record<string, unknown> | null) ?? null,
      createdAt: event.createdAt,
    }));
  }
}
