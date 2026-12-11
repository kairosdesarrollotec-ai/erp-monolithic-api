import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  resolveActorFields,
  type ResolvedActor,
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { formatPendingChargeConcept, roundMoney2 } from '../../domain/pending-charge-rules';
import { PaymentAccessService } from '../services/payment-access.service';
import { ListPendingChargesQuery } from './list-pending-charges.query';

export interface PendingChargeItem {
  id: string;
  returnId: string;
  rentalId: string;
  customerId: string;
  clientName: string;
  vehiclePlate: string | null;
  concepto: string;
  conceptoLabel: string;
  descripcion: string;
  monto: number;
  montoPagado: number;
  saldoPendiente: number;
  moneda: string;
  estado: string;
  createdAt: string;
  paymentMethod?: string | null;
  operationNumber?: string | null;
  payerName?: string | null;
  payerDocumentNumber?: string | null;
  voucherUrl?: string | null;
  paidAt?: string | null;
  registradoPor?: { id: string; correo: string | null; nombre: string } | null;
  registradoEn?: string;
  cobradoPor?: { id: string; correo: string | null; nombre: string } | null;
  cobradoEn?: string | null;
  paidByEmail?: string | null;
  paidByName?: string | null;
}

/**
 * H-D2 + C5 Ronda 4 (11-dic-2026): lista los cargos a cobrar aparte registrados en devoluciones
 * (sin garantía o saldo que excede la garantía) para la pestaña «Cargos pendientes» de Pagos y garantías.
 * Permiso: PAYMENT.READ_LIST; columnas de actor solo para roles con AUDIT.VIEW_ACTORS.
 */
@Injectable()
export class ListPendingChargesHandler {
  constructor(
    private readonly access: PaymentAccessService,
    private readonly prisma: PrismaService,
    @Optional() private readonly matrixAuth?: MatrixAuthorizationService,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(query: ListPendingChargesQuery): Promise<{ data: PendingChargeItem[]; total: number }> {
    const { context, scope } = await this.access.authorize(query, 'READ_LIST');
    const where = {
      organizationId: scope.organizationId,
      operatingCompanyId: scope.companyId,
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.returnPendingCharge.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit,
        skip: query.offset,
        include: {
          customer: { select: { fullName: true } },
          rental: { select: { vehicle: { select: { plate: true } } } },
        },
      }),
      this.prisma.returnPendingCharge.count({ where }),
    ]);

    const canViewActors = this.matrixAuth
      ? await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'AUDIT', 'VIEW_ACTORS', {
          companyId: context.companyId,
          branchId: context.branchId,
        })
      : false;

    const actorUids = rows.flatMap((r) => [r.createdBy, r.paidBy]).filter((u): u is string => Boolean(u));
    const actors: Map<string, ResolvedActor> =
      canViewActors && this.nameResolver && actorUids.length > 0
        ? typeof this.nameResolver.resolveActors === 'function'
          ? await this.nameResolver.resolveActors(actorUids, scope.companyId)
          : new Map(
              Array.from((await this.nameResolver.resolveNames(actorUids, scope.companyId)).entries()).map(
                ([uid, nombre]) => [uid, { correo: nombre.includes('@') ? nombre : null, nombre }],
              ),
            )
        : new Map<string, ResolvedActor>();

    const voucherDocIds = rows
      .map((r) => r.voucherDocumentId)
      .filter((id): id is string => Boolean(id));
    const voucherDocs =
      voucherDocIds.length > 0 && typeof this.prisma.rentalDocument?.findMany === 'function'
        ? await this.prisma.rentalDocument.findMany({
            where: { id: { in: voucherDocIds } },
            select: { id: true, objectUrl: true },
          })
        : [];
    const voucherUrlById = new Map<string, string>(voucherDocs.map((d) => [d.id, d.objectUrl]));

    return {
      data: rows.map((r) => {
        const monto = roundMoney2(Number(r.amount));
        const montoPagado = roundMoney2(Number(r.paidAmount ?? 0));
        const saldoPendiente = roundMoney2(Math.max(0, monto - montoPagado));
        const createdActor = canViewActors
          ? resolveActorFields({ uid: r.createdBy, actorsMap: actors })
          : null;
        const paidActor = canViewActors
          ? resolveActorFields({ uid: r.paidBy, actorsMap: actors, fallbackName: r.paidByName })
          : null;
        return {
          id: r.id,
          returnId: r.returnId,
          rentalId: r.rentalId,
          customerId: r.customerId,
          clientName: r.customer?.fullName ?? '',
          vehiclePlate: r.rental?.vehicle?.plate ?? null,
          concepto: r.concept,
          conceptoLabel: formatPendingChargeConcept(r.concept),
          descripcion: r.description,
          monto,
          montoPagado,
          saldoPendiente,
          moneda: r.currency,
          estado: r.status,
          createdAt: r.createdAt.toISOString(),
          paymentMethod: r.paymentMethod ?? null,
          operationNumber: r.paymentOperationNumber ?? null,
          payerName: r.payerName ?? null,
          payerDocumentNumber: r.payerDocumentNumber ?? null,
          voucherUrl: r.voucherDocumentId ? (voucherUrlById.get(r.voucherDocumentId) ?? null) : null,
          paidAt: r.paidAt ? r.paidAt.toISOString() : null,
          ...(canViewActors
            ? {
                registradoPor: r.createdBy
                  ? {
                      id: r.createdBy,
                      correo: createdActor?.correo ?? null,
                      nombre: createdActor?.nombre ?? UNKNOWN_ACTOR_LABEL,
                    }
                  : null,
                registradoEn: r.createdAt.toISOString(),
                cobradoPor: r.paidBy
                  ? {
                      id: r.paidBy,
                      correo: paidActor?.correo ?? null,
                      nombre: paidActor?.nombre ?? UNKNOWN_ACTOR_LABEL,
                    }
                  : null,
                cobradoEn: r.paidAt ? r.paidAt.toISOString() : null,
                paidByEmail: paidActor?.correo ?? null,
                paidByName: paidActor?.nombre ?? null,
              }
            : {}),
        };
      }),
      total,
    };
  }
}
