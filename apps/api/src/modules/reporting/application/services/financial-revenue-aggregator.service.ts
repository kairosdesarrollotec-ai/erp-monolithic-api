import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  computeRentalCosts,
  roundMoney,
  toNumberOrNull,
} from '../../../rentals/domain/rental-file-rules';
import type {
  FinancialRevenueBreakdown,
  FinancialVehicleBreakdownItem,
} from '../../presentation/http/dto/financial-kpis.response';

export interface AggregateRevenueInput {
  operatingCompanyId: string;
  branchId?: string | null;
  dateFrom: Date;
  dateTo: Date;
}

export interface FinancialRevenueAggregateResult {
  rentalRevenue: number;
  revenueBreakdown: FinancialRevenueBreakdown;
  byVehicle: FinancialVehicleBreakdownItem[];
  depositsHeld: number;
  depositsReturned: number;
  depositsRetained: number;
  depositsPartiallyRetained: number;
  netDepositsRetained: number;
}

/**
 * Agregador de ingresos facturables/devengados del alquiler para el informe financiero (Fase 2 Ítem B y C).
 * Considera únicamente alquileres cerrados (CLOSED) cuya fecha de cierre real
 * (returns.closed_at o rental_deposits.closed_at) caiga en el rango de fechas.
 * Desglosa el ingreso en 5 líneas y cruza por vehículo.
 */
@Injectable()
export class FinancialRevenueAggregatorService {
  constructor(private readonly prisma: PrismaService) {}

  async aggregate(input: AggregateRevenueInput): Promise<FinancialRevenueAggregateResult> {
    const { operatingCompanyId, branchId, dateFrom, dateTo } = input;
    const branchFilter = branchId ? { branchId } : {};

    // 1. Conteo de alquileres CLOSED sin fecha de cierre real (ni return.closedAt ni deposit.closedAt)
    const closedRentalsWithoutCloseDateCount = await this.prisma.rental.count({
      where: {
        operatingCompanyId,
        status: 'CLOSED',
        ...branchFilter,
        AND: [
          { OR: [{ rentalReturn: { is: null } }, { rentalReturn: { closedAt: null } }] },
          { OR: [{ deposit: { is: null } }, { deposit: { closedAt: null } }] },
        ],
      },
    });

    // 2. Alquileres CLOSED candidatos que podrían haber cerrado en el rango
    const candidateRentals = await this.prisma.rental.findMany({
      where: {
        operatingCompanyId,
        status: 'CLOSED',
        ...branchFilter,
        OR: [
          { rentalReturn: { closedAt: { gte: dateFrom, lte: dateTo } } },
          { deposit: { closedAt: { gte: dateFrom, lte: dateTo } } },
        ],
      },
      include: {
        vehicle: {
          select: {
            id: true,
            plate: true,
            brand: true,
            model: true,
            dailyRate: true,
            rateNormal: true,
            ratePlus: true,
            rateLibre: true,
          },
        },
        rentalReturn: {
          include: {
            immobilizationCharges: true,
          },
        },
        deposit: {
          include: {
            adjustments: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    // Filtrar estrictamente por fecha canónica de cierre real en el periodo:
    // returns.closed_at tiene precedencia sobre rental_deposits.closed_at
    const periodRentals = candidateRentals.filter((r) => {
      const canonicalCloseDate = r.rentalReturn?.closedAt ?? r.deposit?.closedAt ?? null;
      return canonicalCloseDate !== null && canonicalCloseDate >= dateFrom && canonicalCloseDate <= dateTo;
    });

    // 3. Cargos por servicio de aeropuerto asociados a los alquileres del período
    const rentalIds = periodRentals.map((r) => r.id);
    const reservationIds = periodRentals
      .map((r) => r.reservationId)
      .filter((id): id is string => Boolean(id));

    const airportRequests =
      rentalIds.length > 0
        ? await this.prisma.airportServiceRequest.findMany({
            where: {
              operatingCompanyId,
              OR: [
                { targetType: 'RENTAL', targetId: { in: rentalIds } },
                ...(reservationIds.length > 0
                  ? [{ targetType: 'RESERVATION' as const, targetId: { in: reservationIds } }]
                  : []),
              ],
            },
            select: {
              targetType: true,
              targetId: true,
              additionalAmount: true,
            },
          })
        : [];

    const airportAmountByRentalId = new Map<string, number>();
    for (const req of airportRequests) {
      const amt = Number(req.additionalAmount);
      if (req.targetType === 'RENTAL') {
        airportAmountByRentalId.set(
          req.targetId,
          roundMoney((airportAmountByRentalId.get(req.targetId) ?? 0) + amt),
        );
      } else if (req.targetType === 'RESERVATION') {
        const matched = periodRentals.find((r) => r.reservationId === req.targetId);
        if (matched) {
          airportAmountByRentalId.set(
            matched.id,
            roundMoney((airportAmountByRentalId.get(matched.id) ?? 0) + amt),
          );
        }
      }
    }

    // 4. Acumular las 5 líneas de ingreso y garantías retenidas por alquiler y por vehículo
    let totalPlanTariff = 0;
    let totalLateFee = 0;
    let totalFuelPenalty = 0;
    let totalImmobilization = 0;
    let totalAirportService = 0;

    const vehicleMap = new Map<string, FinancialVehicleBreakdownItem>();

    for (const r of periodRentals) {
      const startAtDate = r.startAt ?? r.createdAt;
      const scheduledEndDate = r.expectedEndAt ?? startAtDate;

      const airportAmount = roundMoney(airportAmountByRentalId.get(r.id) ?? 0);
      const lateFee = roundMoney(toNumberOrNull(r.rentalReturn?.lateChargeAmount) ?? 0);
      const fuelPenalty = roundMoney(toNumberOrNull(r.rentalReturn?.fuelPenaltyAmount) ?? 0);
      const immobilization = roundMoney(
        r.rentalReturn?.immobilizationCharges?.reduce((sum, c) => sum + Number(c.totalAmount), 0) ?? 0,
      );

      const costs = computeRentalCosts({
        planCode: r.planCode,
        vehicle: r.vehicle,
        startAt: startAtDate,
        expectedEndAt: scheduledEndDate,
        airportServiceAmount: airportAmount,
        lateFee,
        fuelPenalty,
      });

      const planTariff = costs.rentalTotal;
      const rentalRevenue = roundMoney(
        planTariff + lateFee + fuelPenalty + immobilization + airportAmount,
      );

      totalPlanTariff = roundMoney(totalPlanTariff + planTariff);
      totalLateFee = roundMoney(totalLateFee + lateFee);
      totalFuelPenalty = roundMoney(totalFuelPenalty + fuelPenalty);
      totalImmobilization = roundMoney(totalImmobilization + immobilization);
      totalAirportService = roundMoney(totalAirportService + airportAmount);

      // Garantía retenida del alquiler (aparte de la tarifa del alquiler)
      // Alineado con el total global: ajustes DISCOUNT creados en el período [dateFrom, dateTo]
      let retainedForRental = 0;
      if (r.deposit?.status === 'RETAINED') {
        retainedForRental = Number(r.deposit.originalAmount);
      } else if (r.deposit?.status === 'PARTIALLY_RETAINED') {
        retainedForRental =
          r.deposit.adjustments
            ?.filter(
              (a) =>
                a.type === 'DISCOUNT' &&
                a.createdAt >= dateFrom &&
                a.createdAt <= dateTo,
            )
            .reduce((sum, a) => sum + Number(a.amount), 0) ?? 0;
      }
      retainedForRental = roundMoney(retainedForRental);

      const vId = r.vehicleId;
      const vehicleModel = `${r.vehicle.brand} ${r.vehicle.model}`.trim();
      const existingV = vehicleMap.get(vId);

      if (existingV) {
        existingV.planTariffAmount = roundMoney(existingV.planTariffAmount + planTariff);
        existingV.lateFeeAmount = roundMoney(existingV.lateFeeAmount + lateFee);
        existingV.fuelPenaltyAmount = roundMoney(existingV.fuelPenaltyAmount + fuelPenalty);
        existingV.immobilizationAmount = roundMoney(existingV.immobilizationAmount + immobilization);
        existingV.airportServiceAmount = roundMoney(existingV.airportServiceAmount + airportAmount);
        existingV.rentalRevenue = roundMoney(existingV.rentalRevenue + rentalRevenue);
        existingV.retainedDeposits = roundMoney(existingV.retainedDeposits + retainedForRental);
      } else {
        vehicleMap.set(vId, {
          vehicleId: vId,
          vehiclePlate: r.vehicle.plate,
          vehicleModel,
          planTariffAmount: planTariff,
          lateFeeAmount: lateFee,
          fuelPenaltyAmount: fuelPenalty,
          immobilizationAmount: immobilization,
          airportServiceAmount: airportAmount,
          rentalRevenue,
          retainedDeposits: retainedForRental,
        });
      }
    }

    const totalBillableRevenue = roundMoney(
      totalPlanTariff + totalLateFee + totalFuelPenalty + totalImmobilization + totalAirportService,
    );

    const revenueBreakdown: FinancialRevenueBreakdown = {
      planTariffAmount: totalPlanTariff,
      lateFeeAmount: totalLateFee,
      fuelPenaltyAmount: totalFuelPenalty,
      immobilizationAmount: totalImmobilization,
      airportServiceAmount: totalAirportService,
      totalBillableRevenue,
      closedRentalsWithoutCloseDateCount,
    };

    // 5. Garantías en custodia (HELD), devueltas (RELEASE), y retenidas globales del período (acotadas a sede si aplica)
    const rentalCompanyFilter = { rental: { operatingCompanyId, ...branchFilter } };

    const [heldAgg, returnedAgg, retainedAgg, partialRetainedAgg] = await Promise.all([
      this.prisma.rentalDeposit.aggregate({
        _sum: { originalAmount: true },
        where: { ...rentalCompanyFilter, status: 'HELD' },
      }),
      this.prisma.rentalDepositAdjustment.aggregate({
        _sum: { amount: true },
        where: {
          deposit: rentalCompanyFilter,
          type: 'RELEASE',
          createdAt: { gte: dateFrom, lte: dateTo },
        },
      }),
      this.prisma.rentalDeposit.aggregate({
        _sum: { originalAmount: true },
        where: {
          ...rentalCompanyFilter,
          status: 'RETAINED',
          OR: [
            { closedAt: { gte: dateFrom, lte: dateTo } },
            { rental: { rentalReturn: { closedAt: { gte: dateFrom, lte: dateTo } } } },
          ],
        },
      }),
      this.prisma.rentalDepositAdjustment.aggregate({
        _sum: { amount: true },
        where: {
          deposit: { ...rentalCompanyFilter, status: 'PARTIALLY_RETAINED' },
          type: 'DISCOUNT',
          createdAt: { gte: dateFrom, lte: dateTo },
        },
      }),
    ]);

    const depositsHeld = Number(heldAgg._sum.originalAmount ?? 0);
    const depositsReturned = Number(returnedAgg._sum.amount ?? 0);
    const depositsRetained = Number(retainedAgg._sum.originalAmount ?? 0);
    const depositsPartiallyRetained = Number(partialRetainedAgg._sum.amount ?? 0);
    const netDepositsRetained = roundMoney(depositsRetained + depositsPartiallyRetained);

    const byVehicle = Array.from(vehicleMap.values()).sort((a, b) => b.rentalRevenue - a.rentalRevenue);

    return {
      rentalRevenue: totalBillableRevenue,
      revenueBreakdown,
      byVehicle,
      depositsHeld,
      depositsReturned,
      depositsRetained,
      depositsPartiallyRetained,
      netDepositsRetained,
    };
  }
}
