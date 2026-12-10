import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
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
  descripcion: string;
  monto: number;
  moneda: string;
  estado: string;
  createdAt: string;
  registradoPor?: { id: string; nombre: string } | null;
  registradoEn?: string;
}

/**
 * H-D2 (10-dic-2026): lista los cargos a cobrar aparte registrados en devoluciones sin garantía
 * (multa de combustible, daños, retraso, paralización) para la pantalla de Pagos y garantías.
 * Permiso: PAYMENT.READ_LIST (mismo que garantías y pagos recibidos).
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

    const names =
      canViewActors && this.nameResolver && rows.length > 0
        ? await this.nameResolver.resolveNames(
            rows.map((r) => r.createdBy),
            scope.companyId,
          )
        : new Map<string, string>();

    return {
      data: rows.map((r) => ({
        id: r.id,
        returnId: r.returnId,
        rentalId: r.rentalId,
        customerId: r.customerId,
        clientName: r.customer?.fullName ?? '',
        vehiclePlate: r.rental?.vehicle?.plate ?? null,
        concepto: r.concept,
        descripcion: r.description,
        monto: Math.round((Number(r.amount) + Number.EPSILON) * 100) / 100,
        moneda: r.currency,
        estado: r.status,
        createdAt: r.createdAt.toISOString(),
        ...(canViewActors
          ? {
              registradoPor: r.createdBy
                ? { id: r.createdBy, nombre: names.get(r.createdBy) ?? r.createdBy }
                : null,
              registradoEn: r.createdAt.toISOString(),
            }
          : {}),
      })),
      total,
    };
  }
}
