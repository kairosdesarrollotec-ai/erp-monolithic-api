import { Injectable, Optional } from '@nestjs/common';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  type ResolvedActor,
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { PaymentMovement, PaymentMovementRepositoryPort } from '../ports/payment-movement-repository.port';
import { PaymentAccessService } from '../services/payment-access.service';
import { ListPaymentMovementsQuery } from './list-payment-movements.query';

export type PaymentMovementWithActor = PaymentMovement & {
  registradoPor?: { id: string; correo: string | null; nombre: string } | null;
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
    const actors: Map<string, ResolvedActor> =
      this.nameResolver && uids.length > 0
        ? typeof this.nameResolver.resolveActors === 'function'
          ? await this.nameResolver.resolveActors(uids, scope.companyId)
          : new Map(
              Array.from((await this.nameResolver.resolveNames(uids, scope.companyId)).entries()).map(
                ([uid, nombre]) => [uid, { correo: nombre.includes('@') ? nombre : null, nombre }],
              ),
            )
        : new Map<string, ResolvedActor>();

    return {
      total: result.total,
      data: result.data.map((m) => {
        const actor = m.registeredBy ? actors.get(m.registeredBy) : undefined;
        return {
          ...m,
          registradoPor: m.registeredBy
            ? {
                id: m.registeredBy,
                correo: actor?.correo ?? null,
                nombre: actor?.nombre ?? UNKNOWN_ACTOR_LABEL,
              }
            : null,
          registradoEn: m.registeredAt.toISOString(),
        };
      }),
    };
  }
}
