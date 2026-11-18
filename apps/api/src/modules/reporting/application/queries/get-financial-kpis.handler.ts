import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { GetFinancialKpisQuery } from './get-financial-kpis.query';
import { validateDateRange } from './reporting.utils';
import { toLimaDateString } from '../../../../common/time/lima-time';
import { FinancialExpensesAggregatorService } from '../services/financial-expenses-aggregator.service';
import { FinancialRevenueAggregatorService } from '../services/financial-revenue-aggregator.service';
import { roundMoney } from '../../../rentals/domain/rental-file-rules';
import type {
  FinancialKpisResult,
  FinancialVehicleBreakdownItem,
} from '../../presentation/http/dto/financial-kpis.response';

/**
 * REP-01 / BR-REP-003 / BR-REP-005 / BR-GAS-009 / BR-GAS-010 / Fase 2 Ítems A, B, C.
 *
 * Requiere permiso REPORT.READ_FINANCIAL.
 * El bloque de gastos del período (incluida Planilla) solo se incluye si el actor posee EXPENSE.READ.
 * Los ingresos facturables/devengados del alquiler se desglosan en 5 líneas para alquileres cerrados (CLOSED)
 * con fecha de cierre real en el período (returns.closed_at o rental_deposits.closed_at).
 * Cruce de ingresos y gastos por vehículo en el período.
 * Aislamiento multiempresa.
 * Rango máximo 90 días.
 */
@Injectable()
export class GetFinancialKpisHandler {
  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly prisma: PrismaService,
    private readonly expensesAggregator: FinancialExpensesAggregatorService,
    private readonly revenueAggregator: FinancialRevenueAggregatorService,
  ) {}

  async execute(query: GetFinancialKpisQuery): Promise<FinancialKpisResult> {
    validateDateRange(query.dateFrom, query.dateTo);

    const ctx = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    await this.matrixAuth.assertAllowed(
      ctx.organizationId,
      ctx.roleId,
      'REPORT',
      'READ_FINANCIAL',
      { companyId: ctx.companyId, branchId: ctx.branchId },
    );

    const scope = { companyId: ctx.companyId, branchId: ctx.branchId };
    const canReadExpenses = await this.matrixAuth.isAllowed(
      ctx.organizationId,
      ctx.roleId,
      'EXPENSE',
      'READ',
      scope,
    );

    // 1. Agregación de ingresos desglosados (5 líneas) y garantías (Fase 2 Ítem B)
    const revenueData = await this.revenueAggregator.aggregate({
      operatingCompanyId: ctx.companyId,
      branchId: query.branchId,
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
    });

    // 2. Agregación de gastos y cruce por vehículo si el actor cuenta con EXPENSE.READ (Fase 2 Ítem A y C)
    let expenses = undefined;
    let byVehicle: FinancialVehicleBreakdownItem[] = revenueData.byVehicle;

    if (canReadExpenses) {
      expenses = await this.expensesAggregator.aggregate({
        operatingCompanyId: ctx.companyId,
        branchId: query.branchId,
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        rentalRevenue: revenueData.rentalRevenue,
      });

      const expByVehicle = new Map<string, number>();
      for (const vExp of expenses.byVehicle) {
        expByVehicle.set(vExp.vehicleId, vExp.amount);
      }

      const vehicleMap = new Map<string, FinancialVehicleBreakdownItem>();
      for (const item of revenueData.byVehicle) {
        const expAmount = expByVehicle.get(item.vehicleId) ?? 0;
        vehicleMap.set(item.vehicleId, {
          ...item,
          expensesAmount: expAmount,
          netResultReferential: roundMoney(item.rentalRevenue - expAmount),
        });
      }

      // Incorporar vehículos que tuvieron gastos pero no alquileres en el período
      for (const vExp of expenses.byVehicle) {
        if (!vehicleMap.has(vExp.vehicleId)) {
          vehicleMap.set(vExp.vehicleId, {
            vehicleId: vExp.vehicleId,
            vehiclePlate: vExp.vehiclePlate,
            vehicleModel: vExp.vehicleModel ?? '',
            planTariffAmount: 0,
            lateFeeAmount: 0,
            fuelPenaltyAmount: 0,
            immobilizationAmount: 0,
            airportServiceAmount: 0,
            rentalRevenue: 0,
            retainedDeposits: 0,
            expensesAmount: vExp.amount,
            netResultReferential: roundMoney(0 - vExp.amount),
          });
        }
      }

      byVehicle = Array.from(vehicleMap.values()).sort(
        (a, b) => b.rentalRevenue - a.rentalRevenue,
      );
    }

    return {
      companyId: ctx.companyId,
      branchId: query.branchId ?? null,
      dateFrom: toLimaDateString(query.dateFrom),
      dateTo: toLimaDateString(query.dateTo),
      kpis: {
        rentalRevenue: revenueData.rentalRevenue,
        revenueBreakdown: revenueData.revenueBreakdown,
        depositsHeld: revenueData.depositsHeld,
        depositsReturned: revenueData.depositsReturned,
        depositsRetained: revenueData.depositsRetained,
        depositsPartiallyRetained: revenueData.depositsPartiallyRetained,
        netDepositsRetained: revenueData.netDepositsRetained,
      },
      byVehicle,
      ...(expenses ? { expenses } : {}),
      generatedAt: new Date().toISOString(),
    };
  }
}
