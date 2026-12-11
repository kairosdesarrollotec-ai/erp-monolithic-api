import { Injectable, Optional } from '@nestjs/common';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
import { PaymentMovement, PaymentMovementRepositoryPort } from '../ports/payment-movement-repository.port';
import { PaymentAccessService } from '../services/payment-access.service';
import { ListPaymentMovementsQuery } from './list-payment-movements.query';

export type PaymentMovementWithActor = PaymentMovement & {
  registradoPor?: { id: string; nombre: string } | null;
  registradoEn?: string;
};

/**
 * Pagos recibidos (reserva, garantia y alquiler) con medio, nº de operacion, pagador y voucher, para que Finanzas
 * vea lo registrado en cada proceso. Solo lectura, misma politica que la bandeja de garantias (PAYMENT.READ_LIST).
 * H-N21: incluye `registradoPor` / `registradoEn` solo para roles con permiso explícito `AUDIT.VIEW_ACTORS`.
 */
@Injectable()
export class ListPaymentMovementsHandler {
  constructor(
    private readonly access: PaymentAccessService,
    private readonly movements: PaymentMovementRepositoryPort,
    @Optional() private readonly matrixAuth?: MatrixAuthorizationService,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(query: ListPaymentMovementsQuery): Promise<{ data: PaymentMovementWithActor[]; total: number }> {
    const { context, scope } = await this.access.authorize(query, 'READ_LIST');
    const result = await this.movements.list(scope, {
      source: query.source,
      limit: query.limit,
      offset: query.offset,
    });

    const canViewActors = this.matrixAuth
      ? await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'AUDIT', 'VIEW_ACTORS', {
          companyId: context.companyId,
          branchId: context.branchId,
        })
      : false;

    if (!canViewActors) {
      return result;
    }

    const uids = result.data.map((m) => m.registeredBy).filter((u): u is string => Boolean(u));
    const names =
      this.nameResolver && uids.length > 0
        ? await this.nameResolver.resolveNames(uids, scope.companyId)
        : new Map<string, string>();

    return {
      total: result.total,
      data: result.data.map((m) => ({
        ...m,
        registradoPor: m.registeredBy
          ? { id: m.registeredBy, nombre: names.get(m.registeredBy) ?? m.registeredBy }
          : null,
        registradoEn: m.registeredAt.toISOString(),
      })),
    };
  }
}
