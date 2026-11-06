import { Injectable, Logger, Optional } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { IncidentDetailRecord, IncidentRepositoryPort } from '../ports/incident-repository.port';
import { IncidentLinksPort, IncidentRentalRef } from '../ports/incident-links.port';
import { IncidentBellNotificationPort } from '../ports/incident-bell-notification.port';
import { IncidentAccessService } from '../services/incident-access.service';
import { IncidentRentalNotDeliveredError, IncidentRentalNotFoundError, IncidentReturnNotFoundError } from '../../domain/incident-errors';
import { assertSeverityAllowedForType, requireText } from '../../domain/incident-rules';
import { INCIDENT_TYPE_SPANISH_LABELS } from '../../domain/incident-catalog';
import { CreateIncidentCommand } from './create-incident.command';

/** A-06: estados de alquiler previos a la entrega (o cancelados sin entregar) donde no se registran incidencias. */
const NOT_DELIVERED_RENTAL_STATUSES: ReadonlySet<string> = new Set([
  'DRAFT',
  'VALIDATION',
  'NOTARY_EVALUATION',
  'CONTRACTING',
  'PENDING_DELIVERY',
  'CANCELLED',
]);

/**
 * INC-01 "Registrar incidencia". Crea la incidencia en ABIERTA ligada a un Alquiler (y opcionalmente a una Devolucion
 * del mismo alquiler) con su primera entrada REPORTED del historial. Auditoria (INCIDENT_REGISTERED) y outbox
 * (IncidentRegistered.v1) en la misma transaccion. Responsable por defecto: quien registra; fecha de reporte por
 * defecto: ahora.
 */
@Injectable()
export class CreateIncidentHandler {
  private readonly logger = new Logger(CreateIncidentHandler.name);

  constructor(
    private readonly access: IncidentAccessService,
    private readonly incidents: IncidentRepositoryPort,
    private readonly links: IncidentLinksPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    @Optional() private readonly bellNotification?: IncidentBellNotificationPort,
  ) {}

  async execute(command: CreateIncidentCommand): Promise<IncidentDetailRecord> {
    const { context, scope } = await this.access.authorize(command, 'CREATE');
    assertSeverityAllowedForType(command.type, command.severity);
    const description = requireText(command.description, 'description');
    const suggestion = command.suggestion?.trim() ? command.suggestion.trim() : undefined;
    const now = this.clock.now();
    const reportedAt = command.reportedAt ?? now;
    const responsibleUserId = command.responsibleUserId?.trim() || command.firebaseUid;

    let targetRental: IncidentRentalRef | null = null;

    const created = await this.transactionManager.run(async (tx) => {
      const rental = await this.links.findRental(command.rentalId, scope, tx);
      if (!rental) {
        throw new IncidentRentalNotFoundError(command.rentalId);
      }
      if (rental.status && NOT_DELIVERED_RENTAL_STATUSES.has(rental.status)) {
        throw new IncidentRentalNotDeliveredError(rental.status);
      }
      targetRental = rental;
      if (command.returnId) {
        const rentalReturn = await this.links.findReturn(command.returnId, scope, tx);
        if (!rentalReturn) {
          throw new IncidentReturnNotFoundError(command.returnId);
        }
        if (rentalReturn.rentalId !== rental.id) {
          throw new IncidentReturnNotFoundError(
            command.returnId,
            `La devolucion ${command.returnId} no pertenece al alquiler ${rental.id}.`,
          );
        }
      }

      const record = await this.incidents.create(
        {
          ...scope,
          rentalId: rental.id,
          returnId: command.returnId,
          type: command.type,
          severity: command.severity,
          description,
          suggestion,
          reportedAt,
          responsibleUserId,
          createdBy: command.firebaseUid,
          now,
        },
        tx,
      );

      await this.auditRepository.recordIncidentEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          incidentId: record.id,
          action: 'INCIDENT_REGISTERED',
          changes: {
            rentalId: record.rentalId,
            returnId: record.returnId,
            type: record.type,
            severity: record.severity,
            reportedAt: record.reportedAt.toISOString(),
            responsibleUserId: record.responsibleUserId,
          },
        },
        tx,
      );
      await this.outboxRepository.publish(
        {
          aggregateType: 'incident',
          aggregateId: record.id,
          eventType: 'IncidentRegistered.v1',
          payload: {
            incidentId: record.id,
            rentalId: record.rentalId,
            returnId: record.returnId,
            type: record.type,
            severity: record.severity,
            status: record.status,
            reportedAt: record.reportedAt.toISOString(),
            responsibleUserId: record.responsibleUserId,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
          },
        },
        tx,
      );

      return record;
    });

    if (command.severity === 'GRAVE' && targetRental) {
      await this.notifyManagement(created, targetRental, context.organizationId, context.companyId, context.branchId);
    }

    return created;
  }

  /**
   * O-47: todas las incidencias de gravedad GRAVE (Remolque, Conductor no autorizado, Choque o daño, etc.)
   * generan notificación a Gerencia (campana) al registrarse, sin UUID en el texto.
   * No bloqueante: un fallo no revierte el registro de la incidencia.
   */
  private async notifyManagement(
    created: IncidentDetailRecord,
    rental: IncidentRentalRef,
    organizationId: string,
    companyId: string,
    branchId: string,
  ): Promise<void> {
    if (!this.bellNotification) return;
    try {
      const typeLabel = INCIDENT_TYPE_SPANISH_LABELS[created.type] ?? created.type;
      const plate = rental.vehiclePlate?.trim() || 'Vehículo sin placa';
      const customer = rental.customerName?.trim() || 'Cliente';
      const title = `Incidencia grave: ${typeLabel} — ${plate} (${customer})`;

      await this.bellNotification.notifyRoles({
        organizationId,
        operatingCompanyId: companyId,
        branchId,
        roles: ['GERENCIA'],
        notificationType: 'INCIDENT_GRAVE',
        title,
        deepLink: `/incidencias/${created.id}`,
        sourceEventPrefix: `incident-grave:${created.id}`,
        isEscalated: true,
      });
    } catch (error) {
      this.logger.error(`Error notifying management for grave incident ${created.id}: ${(error as Error).message}`);
    }
  }
}
