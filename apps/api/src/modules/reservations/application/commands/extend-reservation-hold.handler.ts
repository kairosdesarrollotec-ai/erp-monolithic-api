import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ReservationRepositoryPort, ReservationRecord } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { ReservationStateConflictError } from '../../domain/reservation-errors';
import { ExtendReservationHoldCommand } from './extend-reservation-hold.command';

const MIN_REASON_LENGTH = 5;

/**
 * T5 (Ola 2) - `POST /reservations/{id}/hold/extend`.
 *
 * Amplía el bloqueo temporal de una reserva en borrador (DRAFT):
 * - Permiso operativo de Front Office (`RESERVATION.CREATE`).
 * - Modalidad presencial (30 min iniciales): ampliable hasta un tope acumulado de 60 min totales.
 * - Modalidad remota (2 h): no admite ampliación -> 422 HOLD_EXTENSION_LIMIT_EXCEEDED.
 * - Exige motivo escrito (>= 5 caracteres) y se audita en `audit_events` dentro de la misma transacción.
 */
@Injectable()
export class ExtendReservationHoldHandler {
  constructor(
    private readonly reservations: ReservationRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    @Optional() private readonly clock?: ClockPort,
  ) {}

  async execute(command: ExtendReservationHoldCommand): Promise<ReservationRecord> {
    const trimmedReason = command.reason?.trim() ?? '';
    if (trimmedReason.length < MIN_REASON_LENGTH) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'REASON_REQUIRED',
        detail: `Indica el motivo de la ampliación del bloqueo temporal (mínimo ${MIN_REASON_LENGTH} caracteres).`,
      });
    }

    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RESERVATION', 'CREATE', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.reservations.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Reserva no encontrada.');
    }
    if (existing.status !== 'DRAFT') {
      throw new ReservationStateConflictError('ampliar el bloqueo temporal de', existing.status);
    }

    const now = this.clock?.now() ?? new Date();

    return this.transactionManager.run(
      async (tx) => {
        if (!this.reservations.extendHold) {
          throw new Error('ReservationRepositoryPort.extendHold no está implementado.');
        }
        const extended = await this.reservations.extendHold(
          {
            ...scope,
            id: command.id,
            additionalMinutes: command.additionalMinutes,
            now,
          },
          tx,
        );

        await this.auditRepository.recordReservationEvent(
          {
            organizationId: context.organizationId,
            actorUserId: command.firebaseUid,
            reservationId: extended.reservation.id,
            action: 'RESERVATION_HOLD_EXTENDED',
            changes: {
              reason: trimmedReason,
              holdChannel: extended.holdChannel,
              appliedMinutes: extended.appliedMinutes,
              extendedCount: extended.extendedCount,
              previousExpiresAt: extended.previousExpiresAt.toISOString(),
              newExpiresAt: extended.newExpiresAt.toISOString(),
            },
          },
          tx,
        );

        return extended.reservation;
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
