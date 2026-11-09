import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { RentalStateConflictError } from '../../domain/rental-errors';
import { RejectExtensionCommand } from './reject-extension.command';

/**
 * UC-ALQ-006 / BR-ALQ-012 - Rechazo de Ampliacion de Alquiler.
 * TDD-ALQ-001.md seccion 8 / 9.4.
 * Transiciona Rental de EXTENSION_PENDING de vuelta a ACTIVE, sin extender el plazo.
 *
 * NOTA (UC-ALQ-006b): este handler cubre el rechazo "simple" (p.ej. el vehiculo no esta
 * disponible, o la solicitud no procede). El incumplimiento grave de BR-ALQ-013 (el cliente no
 * cumple los 4 requisitos y retiene el vehiculo) NO pasa por aqui: lo implementa
 * ReportExtensionBreachHandler (extension BREACH, retencion total de garantia, cliente rojo,
 * constancia para evaluacion legal). Sigue diferido solo el caso compuesto "rechazo + devolucion
 * simultanea del vehiculo": requiere un estado nuevo de Rental sin fuente BDD/SDD aprobada.
 */
@Injectable()
export class RejectExtensionHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
  ) {}

  async execute(command: RejectExtensionCommand): Promise<RentalRecord> {
    const reason = command.reason?.trim();
    if (!reason || reason.length < 5) {
      throw new UnprocessableEntityException({
        code: 'EXTENSION_REJECTION_REASON_REQUIRED',
        detail: 'El motivo del rechazo es obligatorio (mínimo 5 caracteres).',
      });
    }

    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'REJECT_EXTENSION', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.rentals.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Alquiler no encontrado.');
    }
    if (existing.status !== 'EXTENSION_PENDING') {
      throw new RentalStateConflictError('rechazar ampliacion en', existing.status);
    }

    const pendingExtension = await this.rentals.findPendingExtensionByRentalId(existing.id);
    if (!pendingExtension) {
      throw new NotFoundException('No existe una solicitud de ampliacion pendiente para este alquiler.');
    }

    return this.transactionManager.run(async (tx) => {
      const current = await this.rentals.findById(command.id, scope, tx);
      if (!current) {
        throw new NotFoundException('Alquiler no encontrado.');
      }
      if (current.status !== 'EXTENSION_PENDING') {
        throw new RentalStateConflictError('rechazar ampliacion en', current.status);
      }

      const currentExtension = await this.rentals.findPendingExtensionByRentalId(current.id, tx);
      if (!currentExtension) {
        throw new NotFoundException('No existe una solicitud de ampliacion pendiente para este alquiler.');
      }

      const updated = await this.rentals.rejectExtension(
        {
          rentalId: command.id,
          scope,
          expectedVersion: command.expectedVersion,
          extensionId: currentExtension.id,
          updatedBy: command.firebaseUid,
          reason,
        },
        tx,
      );

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: updated.id,
          action: 'EXTENSION_REJECTED',
          changes: {
            extensionId: currentExtension.id,
            newStatus: 'ACTIVE',
            reason,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: updated.id,
          eventType: 'AmpliacionRechazada.v1',
          payload: {
            rentalId: updated.id,
            extensionId: currentExtension.id,
          },
        },
        tx,
      );

      return updated;
    });
  }
}
