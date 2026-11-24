import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { VehicleOperationalAvailabilityService } from '../../../fleet/application/services/vehicle-operational-availability.service';
import { ExportReportQuery } from './export-report.query';
import { validateDateRange } from './reporting.utils';
import { toLimaDateString } from '../../../../common/time/lima-time';
import { GetRentalControlHandler } from './get-rental-control.handler';
import { GetRentalControlQuery } from './get-rental-control.query';
import { GetVehicleMonthlyHandler } from './get-vehicle-monthly.handler';
import { GetVehicleMonthlyQuery } from './get-vehicle-monthly.query';
import { FinancialExpensesAggregatorService } from '../services/financial-expenses-aggregator.service';
import { FinancialRevenueAggregatorService } from '../services/financial-revenue-aggregator.service';

export interface ExportReportResult {
  csv: string;
  filename: string;
}

/**
 * REP-01 / BR-REP-003 / BR-REP-005 / BR-EXP-006 / BR-EXP-007 / Fase 2 Ítems A, B — Exportación CSV.
 *
 * Requiere permiso REPORT.EXPORT.
 * Aislamiento multiempresa.
 * Rango máximo 90 días.
 */
@Injectable()
export class ExportReportHandler {
  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => GetRentalControlHandler))
    private readonly getRentalControl: GetRentalControlHandler,
    @Inject(forwardRef(() => GetVehicleMonthlyHandler))
    private readonly getVehicleMonthly: GetVehicleMonthlyHandler,
    private readonly expensesAggregator: FinancialExpensesAggregatorService,
    private readonly revenueAggregator: FinancialRevenueAggregatorService,
    private readonly availabilityService: VehicleOperationalAvailabilityService,
  ) {}

  async execute(query: ExportReportQuery): Promise<ExportReportResult> {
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
      'EXPORT',
      { companyId: ctx.companyId, branchId: ctx.branchId },
    );

    const operatingCompanyId = ctx.companyId;
    const branchFilter = query.branchId ? { branchId: query.branchId } : {};

    if (query.type === 'rental_control') {
      const month = query.month ?? toLimaDateString(query.dateFrom).slice(0, 7);
      const result = await this.getRentalControl.execute(
        new GetRentalControlQuery(query.firebaseUid, query.companyId, query.branchId, month),
      );

      const rows: string[][] = [
        ['Código', 'Placa', 'Modelo', 'Cliente', 'Documento', 'Contacto', 'Días', 'Salida', 'Retorno pactado', 'Alquiler', 'Garantía', 'Total cargos', 'Medio de pago', 'Plan', 'Observaciones'],
      ];

      for (const item of result.items) {
        rows.push([
          item.code,
          item.vehiclePlate,
          item.vehicleModel,
          item.customerName,
          item.customerDocumentNumber,
          item.customerContact,
          String(item.daysCount),
          item.startAt,
          item.endAt,
          item.rentalAmount.toFixed(2),
          item.depositAmount.toFixed(2),
          item.totalCost.toFixed(2),
          item.paymentMethod,
          item.planName,
          item.observations ?? '',
        ]);
      }

      const csv = rows.map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n');
      const filename = `control-interno-${month}.csv`;
      return { csv, filename };
    }

    if (query.type === 'vehicle_monthly') {
      const month = query.month ?? toLimaDateString(query.dateFrom).slice(0, 7);
      const result = await this.getVehicleMonthly.execute(
        new GetVehicleMonthlyQuery(query.firebaseUid, query.companyId, query.branchId, month),
      );

      const rows: string[][] = [
        ['Placa', 'Marca', 'Modelo', 'Código alquiler', 'Cliente', 'Salida', 'Retorno pactado', 'Retorno real', 'Plan', 'Observaciones'],
      ];

      for (const v of result.vehicles) {
        if (v.rentals.length === 0) {
          rows.push([v.plate, v.brand, v.model, '', 'Sin alquileres en el mes', '', '', '', '', '']);
        } else {
          for (const r of v.rentals) {
            rows.push([
              v.plate,
              v.brand,
              v.model,
              r.code,
              r.customerName,
              r.startAt,
              r.endAt,
              r.actualReturnAt ?? '',
              r.planName,
              r.observations ?? '',
            ]);
          }
        }
      }

      const csv = rows.map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n');
      const filename = `resumen-vehiculos-${month}.csv`;
      return { csv, filename };
    }

    const rows: string[][] = [['Metrica', 'Valor', 'Periodo', 'Empresa']];

    if (query.type === 'operational' || query.type === 'combined') {
      const [
        rentalsCount,
        activeReservations,
        pendingReturns,
        availableCandidateVehicles,
        openIncidents,
      ] = await Promise.all([
        this.prisma.rental.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            createdAt: { gte: query.dateFrom, lte: query.dateTo },
          },
        }),
        this.prisma.reservation.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            status: 'CONFIRMED',
          },
        }),
        this.prisma.rentalReturn.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            status: { in: ['PROGRAMADA', 'RECEPCION_PROVISIONAL'] },
          },
        }),
        this.prisma.vehicle.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            status: 'AVAILABLE',
          },
          select: { id: true },
        }),
        this.prisma.incident.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            status: { in: ['ABIERTA', 'VIA_LEGAL'] },
          },
        }),
      ]);

      const candidateIds = availableCandidateVehicles.map((v) => v.id);
      const availabilityMap = await this.availabilityService.checkAvailabilityBatch(candidateIds);
      let availableVehicles = 0;
      let blockedVehicles = 0;
      for (const v of availableCandidateVehicles) {
        const check = availabilityMap.get(v.id);
        if (check && check.available) {
          availableVehicles++;
        } else {
          blockedVehicles++;
        }
      }

      const periodo = `${toLimaDateString(query.dateFrom)}_${toLimaDateString(query.dateTo)}`;
      rows.push(['Alquileres activos', String(rentalsCount), periodo, operatingCompanyId]);
      rows.push(['Reservas activas', String(activeReservations), periodo, operatingCompanyId]);
      rows.push(['Devoluciones pendientes', String(pendingReturns), periodo, operatingCompanyId]);
      rows.push(['Vehiculos disponibles', String(availableVehicles), periodo, operatingCompanyId]);
      rows.push(['Vehiculos bloqueados por pendientes', String(blockedVehicles), periodo, operatingCompanyId]);
      rows.push(['Incidencias abiertas', String(openIncidents), periodo, operatingCompanyId]);
    }

    if (query.type === 'financial' || query.type === 'combined') {
      const revenueData = await this.revenueAggregator.aggregate({
        operatingCompanyId,
        branchId: query.branchId,
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
      });

      const periodo = `${toLimaDateString(query.dateFrom)}_${toLimaDateString(query.dateTo)}`;
      rows.push(['Ingresos totales por alquiler (facturable/devengado)', String(revenueData.rentalRevenue), periodo, operatingCompanyId]);
      rows.push(['Tarifa de plan pactada', String(revenueData.revenueBreakdown.planTariffAmount), periodo, operatingCompanyId]);
      rows.push(['Cargo por retraso (mora)', String(revenueData.revenueBreakdown.lateFeeAmount), periodo, operatingCompanyId]);
      rows.push(['Multa por combustible', String(revenueData.revenueBreakdown.fuelPenaltyAmount), periodo, operatingCompanyId]);
      rows.push(['Cargo por inmovilizacion en taller', String(revenueData.revenueBreakdown.immobilizationAmount), periodo, operatingCompanyId]);
      rows.push(['Cargo por servicio de aeropuerto', String(revenueData.revenueBreakdown.airportServiceAmount), periodo, operatingCompanyId]);
      rows.push(['Garantias en custodia (HELD)', String(revenueData.depositsHeld), periodo, operatingCompanyId]);
      rows.push(['Garantias retenidas (RETAINED)', String(revenueData.depositsRetained), periodo, operatingCompanyId]);
      rows.push(['Garantias devueltas (RELEASE)', String(revenueData.depositsReturned), periodo, operatingCompanyId]);
      rows.push(['Alquileres cerrados sin fecha de cierre real', String(revenueData.revenueBreakdown.closedRentalsWithoutCloseDateCount), periodo, operatingCompanyId]);

      // Fase 2 Ítem A: la exportación CSV solo incluye gastos (incluida Planilla) si el actor tiene EXPENSE.READ
      const canReadExpenses = await this.matrixAuth.isAllowed(
        ctx.organizationId,
        ctx.roleId,
        'EXPENSE',
        'READ',
        { companyId: ctx.companyId, branchId: ctx.branchId },
      );

      if (canReadExpenses) {
        const expenses = await this.expensesAggregator.aggregate({
          operatingCompanyId,
          branchId: query.branchId,
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
          rentalRevenue: revenueData.rentalRevenue,
        });
        rows.push(['Total gastos (sin anulados)', String(expenses.totalExpenses), periodo, operatingCompanyId]);
        for (const cat of expenses.byCategory) {
          rows.push([`Gasto categoria: ${cat.categoryName}`, String(cat.amount), periodo, operatingCompanyId]);
        }
        rows.push(['Ingresos menos gastos (referencial)', String(expenses.netIncomeReferential), periodo, operatingCompanyId]);
      }
    }

    const csv = rows.map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n');
    const from = toLimaDateString(query.dateFrom);
    const to = toLimaDateString(query.dateTo);
    const filename = `reporte-${from}_${to}.csv`;

    return { csv, filename };
  }
}
