import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { PaymentAccessService } from '../services/payment-access.service';
import { GetDepositsSummaryQuery } from './get-deposits-summary.query';

export interface DepositsSummaryResult {
  held: number;
  returned: number;
  retained: number;
  partiallyRetained: number;
  totalAmount: number;
  heldAmount: number;
  /** Monto ya liberado al cliente (ajustes RELEASE + garantias devueltas sin ajustes) de garantias RETURNED. */
  returnedAmount: number;
  /** Monto retenido por descuentos, retenciones totales y cargos de inmovilizacion de garantias PARTIALLY_RETAINED. */
  retainedAmount: number;
  /** Monto total retenido de garantias en estado RETAINED (ajustes de retencion o originalAmount si fue directa). */
  fullyRetainedAmount: number;
}

/**
 * PAG-01 — resumen agregado por estado (BR-PAG-007 PAYMENT.READ_LIST).
 * Usado para las tarjetas de totales en la bandeja de garantias.
 */
@Injectable()
export class GetDepositsSummaryHandler {
  constructor(
    private readonly access: PaymentAccessService,
    private readonly prisma: PrismaService,
  ) {}

  async execute(query: GetDepositsSummaryQuery): Promise<DepositsSummaryResult> {
    const { scope } = await this.access.authorize(query, 'READ_LIST');

    const groups = await this.prisma.rentalDeposit.groupBy({
      by: ['status'],
      where: {
        rental: {
          operatingCompanyId: scope.companyId,
          branchId: scope.branchId,
        },
      },
      _count: { id: true },
      _sum: { originalAmount: true },
    });

    const byStatus: Record<string, { count: number; amount: number }> = {};
    for (const g of groups) {
      byStatus[g.status] = {
        count: g._count.id,
        amount: g._sum.originalAmount ? Number(g._sum.originalAmount) : 0,
      };
    }

    const depositScope = { rental: { operatingCompanyId: scope.companyId, branchId: scope.branchId } };

    // 1. «Devueltas» (returnedAmount): sumar solo los RELEASE de garantías que estén en estado RETURNED
    // (más el originalAmount de las RETURNED que no tengan ajustes RELEASE, por si hay registros históricos directos).
    // NUNCA sumar RELEASE de garantías en otro estado.
    const returnedReleaseAdjustments = await this.prisma.rentalDepositAdjustment.aggregate({
      where: {
        deposit: { ...depositScope, status: 'RETURNED' },
        type: 'RELEASE',
      },
      _sum: { amount: true },
    });
    const returnedWithoutRelease = await this.prisma.rentalDeposit.aggregate({
      where: { ...depositScope, status: 'RETURNED', adjustments: { none: { type: 'RELEASE' } } },
      _sum: { originalAmount: true },
    });
    const returnedAmount =
      (returnedReleaseAdjustments._sum.amount ? Number(returnedReleaseAdjustments._sum.amount) : 0) +
      (returnedWithoutRelease._sum.originalAmount ? Number(returnedWithoutRelease._sum.originalAmount) : 0);

    // 2. «Parcialmente retenidas» (retainedAmount): sumar solo las retenciones (DISCOUNT, FULL_RETENTION, IMMOBILIZATION_CHARGE)
    // de garantías que estén en estado PARTIALLY_RETAINED. NUNCA sumar retenciones de garantías RETAINED.
    const partiallyRetainedAdjustments = await this.prisma.rentalDepositAdjustment.aggregate({
      where: {
        deposit: { ...depositScope, status: 'PARTIALLY_RETAINED' },
        type: { in: ['DISCOUNT', 'FULL_RETENTION', 'IMMOBILIZATION_CHARGE'] },
      },
      _sum: { amount: true },
    });
    const retainedAmount = partiallyRetainedAdjustments._sum.amount
      ? Number(partiallyRetainedAdjustments._sum.amount)
      : 0;

    // 3. «Retenidas definitivas» (fullyRetainedAmount): monto total retenido de las garantías en estado RETAINED:
    // suma de sus retenciones si las tienen, o su originalAmount si no tienen ajustes de retención porque se retuvieron directas.
    const retainedAdjustments = await this.prisma.rentalDepositAdjustment.aggregate({
      where: {
        deposit: { ...depositScope, status: 'RETAINED' },
        type: { in: ['DISCOUNT', 'FULL_RETENTION', 'IMMOBILIZATION_CHARGE'] },
      },
      _sum: { amount: true },
    });
    const retainedWithoutAdjustments = await this.prisma.rentalDeposit.aggregate({
      where: {
        ...depositScope,
        status: 'RETAINED',
        adjustments: { none: { type: { in: ['DISCOUNT', 'FULL_RETENTION', 'IMMOBILIZATION_CHARGE'] } } },
      },
      _sum: { originalAmount: true },
    });
    const fullyRetainedAmount =
      (retainedAdjustments._sum.amount ? Number(retainedAdjustments._sum.amount) : 0) +
      (retainedWithoutAdjustments._sum.originalAmount ? Number(retainedWithoutAdjustments._sum.originalAmount) : 0);

    const totalAmount = Object.values(byStatus).reduce((acc, g) => acc + g.amount, 0);

    return {
      held: byStatus['HELD']?.count ?? 0,
      returned: byStatus['RETURNED']?.count ?? 0,
      retained: byStatus['RETAINED']?.count ?? 0,
      partiallyRetained: byStatus['PARTIALLY_RETAINED']?.count ?? 0,
      totalAmount,
      heldAmount: byStatus['HELD']?.amount ?? 0,
      returnedAmount,
      retainedAmount,
      fullyRetainedAmount,
    };
  }
}
