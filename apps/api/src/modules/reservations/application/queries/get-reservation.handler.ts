import { Injectable, NotFoundException } from '@nestjs/common';
import { ReservationRepositoryPort, ReservationRecord } from '../ports/reservation-repository.port';
import { ReservationSaleResolutionRepositoryPort } from '../ports/reservation-sale-resolution-repository.port';
import type { ReservationSaleResolutionRecord } from '../../domain/reservation-sale-resolution';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { GetReservationQuery } from './get-reservation.query';

/**
 * RES-04/RES-05 - detalle de una reserva.
 *
 * Hallazgo critico "IDOR entre sedes/empresas": el scope completo
 * (organizationId + operatingCompanyId + branchId) devuelto por
 * WorkContextAuthorizationService.authorize() se exige en la busqueda,
 * en vez de solo organizationId.
 */
@Injectable()
export class GetReservationHandler {
  constructor(
    private readonly reservations: ReservationRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly saleResolutions: ReservationSaleResolutionRepositoryPort,
  ) {}

  /** Detalle + ultima resolucion por venta del vehiculo (RES-07), si la hubo. */
  async execute(query: GetReservationQuery): Promise<ReservationRecord & { saleResolution: ReservationSaleResolutionRecord | null }> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });
    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RESERVATION', 'READ_DETAIL', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: query.companyId,
      branchId: query.branchId,
    };
    let reservation = await this.reservations.findById(query.id, scope);
    if (!reservation) {
      throw new NotFoundException('Reserva no encontrada.');
    }
    // 2026-12-04: si el bloqueo temporal ya venció y aún no corrió el barrido periódico,
    // registrar RESERVATION_HOLD_EXPIRED y persistir holdExpiredAt de forma idempotente (no bloqueante).
    const now = new Date();
    if (
      reservation.status === 'DRAFT' &&
      reservation.paymentValidatedAt == null &&
      reservation.holdExpiresAt != null &&
      reservation.holdExpiresAt.getTime() <= now.getTime() &&
      this.reservations.expireHoldIfDue
    ) {
      try {
        const expiredAt = await this.reservations.expireHoldIfDue(reservation.id, scope, now);
        if (expiredAt) {
          reservation = { ...reservation, holdExpiresAt: null, holdChannel: null, holdExpiredAt: expiredAt };
        }
      } catch {
        // no bloqueante: el mapper igual deriva holdExpiredAt desde holdExpiresAt vencido.
      }
    }
    const saleResolution = await this.saleResolutions.findLatestByReservationId(reservation.id);
    return { ...reservation, saleResolution };
  }
}
