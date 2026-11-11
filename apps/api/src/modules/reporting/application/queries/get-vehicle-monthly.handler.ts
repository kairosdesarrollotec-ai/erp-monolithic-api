import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { GetVehicleMonthlyQuery } from './get-vehicle-monthly.query';
import type {
  VehicleMonthlySummaryResponse,
  VehicleMonthlyItem,
  VehicleMonthlyRentalItem,
} from '../../presentation/http/dto/vehicle-monthly.response';
import { resolveMonthRange } from './reporting.utils';
import { formatRentalCode } from '../../../rentals/domain/rental-code.helper';
import { rentalPlanName } from '../../../rentals/domain/rental-file-rules';

/**
 * EXP-02 / BR-EXP-007 / SC-EXP-002.02 - Resumen mensual por vehículo (`GET /reporting/vehicle-monthly?month=YYYY-MM`).
 * Requiere permiso REPORT.READ_OPERATIONAL.
 * Agrupa los alquileres del mes por vehículo (los vehículos sin alquiler aparecen con lista vacía).
 * Sin consultas N+1: dos consultas fijas en total (vehículos de la flota y alquileres del mes).
 */
@Injectable()
export class GetVehicleMonthlyHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
  ) {}

  async execute(query: GetVehicleMonthlyQuery): Promise<VehicleMonthlySummaryResponse> {
    let branchId = query.branchId;
    if (!branchId) {
      const assignment = await this.prisma.userCompanyAssignment.findFirst({
        where: { firebaseUid: query.firebaseUid, companyId: query.companyId, active: true },
        select: { branchId: true },
      });
      branchId = assignment?.branchId ?? '';
    }

    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId,
    });

    await this.matrixAuth.assertAllowed(
      context.organizationId,
      context.roleId,
      'REPORT',
      'READ_OPERATIONAL',
      { companyId: context.companyId, branchId: context.branchId },
    );

    const { dateFrom, dateTo } = resolveMonthRange(query.month);

    const vehicles = await this.prisma.vehicle.findMany({
      where: {
        operatingCompanyId: context.companyId,
        ...(query.branchId ? { branchId: query.branchId } : {}),
      },
      select: {
        id: true,
        plate: true,
        brand: true,
        model: true,
      },
      orderBy: { plate: 'asc' },
    });

    const rentals = await this.prisma.rental.findMany({
      where: {
        operatingCompanyId: context.companyId,
        ...(query.branchId ? { branchId: query.branchId } : {}),
        startAt: {
          gte: dateFrom,
          lte: dateTo,
        },
      },
      select: {
        id: true,
        vehicleId: true,
        planCode: true,
        startAt: true,
        expectedEndAt: true,
        createdAt: true,
        cancelNote: true,
        customer: { select: { fullName: true } },
        rentalReturn: {
          select: {
            receivedAt: true,
            notes: true,
          },
        },
      },
      orderBy: { startAt: 'asc' },
    });

    const rentalsByVehicle = new Map<string, VehicleMonthlyRentalItem[]>();
    for (const r of rentals) {
      const startAtDate = r.startAt ?? r.createdAt;
      const scheduledEndDate = r.expectedEndAt ?? startAtDate;
      const item: VehicleMonthlyRentalItem = {
        rentalId: r.id,
        code: formatRentalCode(r.id),
        customerName: r.customer.fullName,
        startAt: startAtDate.toISOString(),
        endAt: scheduledEndDate.toISOString(),
        actualReturnAt: r.rentalReturn?.receivedAt ? r.rentalReturn.receivedAt.toISOString() : null,
        planName: rentalPlanName(r.planCode),
        observations: r.rentalReturn?.notes ?? r.cancelNote ?? null,
      };
      const list = rentalsByVehicle.get(r.vehicleId) ?? [];
      list.push(item);
      rentalsByVehicle.set(r.vehicleId, list);
    }

    const vehicleItems: VehicleMonthlyItem[] = vehicles.map((v) => {
      const vehicleRentals = rentalsByVehicle.get(v.id) ?? [];
      return {
        vehicleId: v.id,
        plate: v.plate,
        brand: v.brand,
        model: v.model,
        rentalsCount: vehicleRentals.length,
        rentals: vehicleRentals,
      };
    });

    return {
      companyId: context.companyId,
      branchId: query.branchId ?? null,
      month: query.month,
      generatedAt: new Date().toISOString(),
      totalVehicles: vehicleItems.length,
      vehicles: vehicleItems,
    };
  }
}
