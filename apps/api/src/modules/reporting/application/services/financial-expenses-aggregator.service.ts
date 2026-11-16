import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import type { FinancialExpensesBlock } from '../../presentation/http/dto/financial-kpis.response';

export interface AggregateExpensesInput {
  operatingCompanyId: string;
  branchId?: string;
  dateFrom: Date;
  dateTo: Date;
  rentalRevenue: number;
}

/**
 * Agregador de gastos del período para el informe financiero (REP-01 / BR-GAS-009 / BR-GAS-010).
 * Calcula totales por categoría y por vehículo excluyendo gastos anulados (VOIDED),
 * e integra los gastos notariales formalizados bajo la categoría virtual «Trámite notarial».
 */
@Injectable()
export class FinancialExpensesAggregatorService {
  constructor(private readonly prisma: PrismaService) {}

  async aggregate(input: AggregateExpensesInput): Promise<FinancialExpensesBlock> {
    const { operatingCompanyId, branchId, dateFrom, dateTo, rentalRevenue } = input;

    const expenseWhere = {
      operatingCompanyId,
      status: 'ACTIVE',
      expenseDate: { gte: dateFrom, lte: dateTo },
      ...(branchId ? { branchId } : {}),
    };

    const companyExpenseWhere = {
      operatingCompanyId,
      type: 'GASTO_NOTARIAL',
      expenseDate: { gte: dateFrom, lte: dateTo },
      ...(branchId ? { branchId } : {}),
    };

    const [activeExpenses, notaryExpenses] = await Promise.all([
      this.prisma.expense.findMany({
        where: expenseWhere,
        include: {
          category: true,
          vehicle: true,
        },
      }),
      this.prisma.companyExpense.findMany({
        where: companyExpenseWhere,
      }),
    ]);

    const categoryMap = new Map<
      string,
      {
        categoryId: string;
        categoryName: string;
        group: 'SERVICIOS_BASICOS' | 'MANTENIMIENTO_VEHICULO' | 'OTROS';
        amount: number;
        count: number;
      }
    >();

    for (const exp of activeExpenses) {
      const catId = exp.categoryId;
      const catName = exp.category?.name ?? 'Sin categoría';
      const catGroup =
        (exp.category?.group as
          | 'SERVICIOS_BASICOS'
          | 'MANTENIMIENTO_VEHICULO'
          | 'OTROS') ?? 'OTROS';
      const amt = Number(exp.amount);

      const existing = categoryMap.get(catId);
      if (existing) {
        existing.amount = Number((existing.amount + amt).toFixed(2));
        existing.count += 1;
      } else {
        categoryMap.set(catId, {
          categoryId: catId,
          categoryName: catName,
          group: catGroup,
          amount: amt,
          count: 1,
        });
      }
    }

    let notaryTotal = 0;
    if (notaryExpenses.length > 0) {
      for (const n of notaryExpenses) {
        notaryTotal += Number(n.amount);
      }
      notaryTotal = Number(notaryTotal.toFixed(2));
      categoryMap.set('00000000-0000-0000-0000-000000000001', {
        categoryId: '00000000-0000-0000-0000-000000000001',
        categoryName: 'Trámite notarial',
        group: 'OTROS',
        amount: notaryTotal,
        count: notaryExpenses.length,
      });
    }

    const vehicleMap = new Map<
      string,
      {
        vehicleId: string;
        vehiclePlate: string;
        amount: number;
        count: number;
      }
    >();

    for (const exp of activeExpenses) {
      if (exp.vehicleId) {
        const vId = exp.vehicleId;
        const vPlate = exp.vehicle?.plate ?? '';
        const amt = Number(exp.amount);

        const existing = vehicleMap.get(vId);
        if (existing) {
          existing.amount = Number((existing.amount + amt).toFixed(2));
          existing.count += 1;
        } else {
          vehicleMap.set(vId, {
            vehicleId: vId,
            vehiclePlate: vPlate,
            amount: amt,
            count: 1,
          });
        }
      }
    }

    let totalActiveExpenses = 0;
    for (const exp of activeExpenses) {
      totalActiveExpenses += Number(exp.amount);
    }
    const totalExpenses = Number((totalActiveExpenses + notaryTotal).toFixed(2));
    const netIncomeReferential = Number((rentalRevenue - totalExpenses).toFixed(2));

    const byCategory = Array.from(categoryMap.values()).sort((a, b) => b.amount - a.amount);
    const byVehicle = Array.from(vehicleMap.values()).sort((a, b) => b.amount - a.amount);

    return {
      totalExpenses,
      byCategory,
      byVehicle,
      netIncomeReferential,
    };
  }
}
