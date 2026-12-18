import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  CreateVehicleInput,
  FleetVehicleRepositoryPort,
  ListVehiclesFilters,
  UpdateVehicleInput,
} from '../../application/ports/fleet-vehicle-repository.port';
import { FleetVehicle, VehicleStatus, VehicleTransmission } from '../../domain/vehicle';
import { findVehicleConflicts } from '../../../../common/persistence/vehicle-overlap';

function toDomain(row: {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string | null;
  plate: string;
  brand: string;
  model: string;
  year: number | null;
  color: string | null;
  category: string | null;
  status: string;
  dailyRate: Prisma.Decimal | null;
  depositMinimum: Prisma.Decimal | null;
  passengerCapacity: number | null;
  seatCount?: number | null;
  video360Url?: string | null;
  chassisSerial?: string | null;
  engineNumber?: string | null;
  bodyType?: string | null;
  internalCode?: string | null;
  initialOdometerKm?: number | null;
  kmPerDay?: number | null;
  washPrice?: Prisma.Decimal | null;
  extensionRate1To3Hours?: Prisma.Decimal | null;
  extensionRate4To5Hours?: Prisma.Decimal | null;
  kmPenaltyPerKm?: Prisma.Decimal | null;
  fuelPrice: Prisma.Decimal | null;
  photoUrl: string | null;
  transmission?: string | null;
  thirdPathEligible: boolean;
  fuelMaxLines?: number | null;
  fuelLevelLinesCapacity?: number | null;
  createdAt: Date;
  createdBy?: string | null;
  createdByName?: string | null;
  updatedAt: Date;
}): FleetVehicle {
  return {
    id: row.id,
    organizationId: row.organizationId,
    operatingCompanyId: row.operatingCompanyId,
    branchId: row.branchId,
    plate: row.plate,
    brand: row.brand,
    model: row.model,
    year: row.year,
    color: row.color,
    category: row.category,
    status: row.status as VehicleStatus,
    dailyRate: row.dailyRate !== null ? Number(row.dailyRate) : null,
    depositMinimum: row.depositMinimum !== null ? Number(row.depositMinimum) : null,
    passengerCapacity: row.passengerCapacity,
    seatCount: row.seatCount ?? null,
    video360Url: row.video360Url ?? null,
    chassisSerial: row.chassisSerial ?? null,
    engineNumber: row.engineNumber ?? null,
    bodyType: row.bodyType ?? null,
    internalCode: row.internalCode ?? null,
    initialOdometerKm: row.initialOdometerKm ?? null,
    kmPerDay: row.kmPerDay ?? null,
    washPrice: row.washPrice != null ? Number(row.washPrice) : null,
    extensionRate1To3Hours: row.extensionRate1To3Hours != null ? Number(row.extensionRate1To3Hours) : null,
    extensionRate4To5Hours: row.extensionRate4To5Hours != null ? Number(row.extensionRate4To5Hours) : null,
    kmPenaltyPerKm: row.kmPenaltyPerKm != null ? Number(row.kmPenaltyPerKm) : null,
    fuelPrice: row.fuelPrice !== null ? Number(row.fuelPrice) : null,
    photoUrl: row.photoUrl,
    transmission: (row.transmission as VehicleTransmission | null | undefined) ?? null,
    thirdPathEligible: row.thirdPathEligible,
    suitableForTrocha: (row as any).suitableForTrocha ?? false,
    rateNormal: (row as any).rateNormal !== null && (row as any).rateNormal !== undefined ? Number((row as any).rateNormal) : null,
    ratePlus: (row as any).ratePlus !== null && (row as any).ratePlus !== undefined ? Number((row as any).ratePlus) : null,
    rateLibre: (row as any).rateLibre !== null && (row as any).rateLibre !== undefined ? Number((row as any).rateLibre) : null,
    fuelPenaltyPerLine: (row as any).fuelPenaltyPerLine !== null && (row as any).fuelPenaltyPerLine !== undefined ? Number((row as any).fuelPenaltyPerLine) : null,
    fuelMaxLines: row.fuelMaxLines ?? null,
    fuelLevelLinesCapacity: row.fuelMaxLines ?? row.fuelLevelLinesCapacity ?? null,
    createdAt: row.createdAt,
    createdBy: row.createdBy ?? null,
    createdByName: row.createdByName ?? null,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PrismaFleetVehicleRepository extends FleetVehicleRepositoryPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async create(input: CreateVehicleInput): Promise<FleetVehicle> {
    const row = await this.prisma.vehicle.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        branchId: input.branchId ?? undefined,
        plate: input.plate,
        brand: input.brand,
        model: input.model,
        year: input.year ?? undefined,
        color: input.color ?? undefined,
        category: input.category ?? undefined,
        status: input.status ?? 'AVAILABLE',
        dailyRate: input.dailyRate !== undefined && input.dailyRate !== null ? new Prisma.Decimal(input.dailyRate) : undefined,
        depositMinimum:
          input.depositMinimum !== undefined && input.depositMinimum !== null
            ? new Prisma.Decimal(input.depositMinimum)
            : undefined,
        passengerCapacity: input.passengerCapacity,
        seatCount: input.seatCount ?? undefined,
        video360Url: input.video360Url ?? undefined,
        chassisSerial: input.chassisSerial,
        engineNumber: input.engineNumber,
        bodyType: input.bodyType,
        internalCode: input.internalCode,
        initialOdometerKm: input.initialOdometerKm,
        kmPerDay: input.kmPerDay,
        washPrice: input.washPrice != null ? new Prisma.Decimal(input.washPrice) : input.washPrice === null ? null : undefined,
        extensionRate1To3Hours: input.extensionRate1To3Hours != null ? new Prisma.Decimal(input.extensionRate1To3Hours) : input.extensionRate1To3Hours === null ? null : undefined,
        extensionRate4To5Hours: input.extensionRate4To5Hours != null ? new Prisma.Decimal(input.extensionRate4To5Hours) : input.extensionRate4To5Hours === null ? null : undefined,
        kmPenaltyPerKm: input.kmPenaltyPerKm != null ? new Prisma.Decimal(input.kmPenaltyPerKm) : input.kmPenaltyPerKm === null ? null : undefined,
        fuelPrice:
          input.fuelPrice !== undefined && input.fuelPrice !== null ? new Prisma.Decimal(input.fuelPrice) : undefined,
        photoUrl: input.photoUrl ?? undefined,
        transmission: input.transmission ?? undefined,
        suitableForTrocha: input.suitableForTrocha ?? false,
        rateNormal: input.rateNormal !== undefined && input.rateNormal !== null ? new Prisma.Decimal(input.rateNormal) : undefined,
        ratePlus: input.ratePlus !== undefined && input.ratePlus !== null ? new Prisma.Decimal(input.ratePlus) : undefined,
        rateLibre: input.rateLibre !== undefined && input.rateLibre !== null ? new Prisma.Decimal(input.rateLibre) : undefined,
        fuelPenaltyPerLine: input.fuelPenaltyPerLine !== undefined && input.fuelPenaltyPerLine !== null ? new Prisma.Decimal(input.fuelPenaltyPerLine) : undefined,
        fuelMaxLines: input.fuelMaxLines !== undefined ? input.fuelMaxLines : undefined,
        fuelLevelLinesCapacity: input.fuelMaxLines !== undefined ? input.fuelMaxLines : undefined,
        ...(input.createdBy ? { createdBy: input.createdBy } : {}),
        ...(input.createdByName ? { createdByName: input.createdByName } : {}),
      },
    });

    return toDomain(row);
  }

  async findById(
    id: string,
    scope: { organizationId: string; operatingCompanyId: string },
  ): Promise<FleetVehicle | null> {
    const row = await this.prisma.vehicle.findFirst({
      where: {
        id,
        organizationId: scope.organizationId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });

    return row ? toDomain(row) : null;
  }

  async findByPlate(plate: string): Promise<FleetVehicle | null> {
    const row = await this.prisma.vehicle.findUnique({
      where: { plate },
    });

    return row ? toDomain(row) : null;
  }

  async findConflicts(vehicleIds: readonly string[], from: Date, to: Date, options?: { quoteByDate?: boolean }) {
    const raw = await findVehicleConflicts(this.prisma, vehicleIds, from, to, { quoteByDate: options?.quoteByDate });
    const mapped = new Map<string, { vehicleId: string; from: Date; to: Date; source: 'COMMITMENT' | 'RESERVATION' }>();
    for (const [vehicleId, conflict] of raw.entries()) {
      mapped.set(vehicleId, {
        vehicleId: conflict.vehicleId,
        from: conflict.from,
        to: conflict.to,
        source: conflict.source === 'COMMITMENT' ? 'COMMITMENT' : 'RESERVATION',
      });
    }
    return mapped;
  }

  async list(
    filters: ListVehiclesFilters,
  ): Promise<{ items: FleetVehicle[]; total: number }> {
    const where: Prisma.VehicleWhereInput = {
      organizationId: filters.organizationId,
      operatingCompanyId: filters.operatingCompanyId,
    };

    if (filters.branchId) {
      where.branchId = filters.branchId;
    }

    if (filters.status) {
      where.status = filters.status;
    }

    if (filters.transmission) {
      where.transmission = filters.transmission;
    }

    if (filters.search) {
      where.OR = [
        { plate: { contains: filters.search, mode: 'insensitive' } },
        { brand: { contains: filters.search, mode: 'insensitive' } },
        { model: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const [rows, total] = await Promise.all([
      this.prisma.vehicle.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filters.limit ?? 50,
        skip: filters.offset ?? 0,
      }),
      this.prisma.vehicle.count({ where }),
    ]);

    return {
      items: rows.map(toDomain),
      total,
    };
  }

  async updateStatus(
    id: string,
    scope: { organizationId: string; operatingCompanyId: string },
    status: VehicleStatus,
  ): Promise<FleetVehicle> {
    const row = await this.prisma.vehicle.update({
      where: {
        id_operatingCompanyId: {
          id,
          operatingCompanyId: scope.operatingCompanyId,
        },
      },
      data: { status },
    });

    return toDomain(row);
  }

  async update(
    id: string,
    scope: { organizationId: string; operatingCompanyId: string },
    input: UpdateVehicleInput,
  ): Promise<FleetVehicle> {
    const row = await this.prisma.vehicle.update({
      where: {
        id_operatingCompanyId: {
          id,
          operatingCompanyId: scope.operatingCompanyId,
        },
      },
      data: {
        branchId: input.branchId ?? undefined,
        brand: input.brand,
        model: input.model,
        year: input.year ?? undefined,
        color: input.color ?? undefined,
        category: input.category ?? undefined,
        dailyRate:
          input.dailyRate !== undefined && input.dailyRate !== null
            ? new Prisma.Decimal(input.dailyRate)
            : undefined,
        depositMinimum:
          input.depositMinimum !== undefined && input.depositMinimum !== null
            ? new Prisma.Decimal(input.depositMinimum)
            : undefined,
        passengerCapacity: input.passengerCapacity ?? undefined,
        seatCount: input.seatCount ?? undefined,
        video360Url: input.video360Url ?? undefined,
        chassisSerial: input.chassisSerial,
        engineNumber: input.engineNumber,
        bodyType: input.bodyType,
        internalCode: input.internalCode,
        initialOdometerKm: input.initialOdometerKm,
        kmPerDay: input.kmPerDay,
        washPrice: input.washPrice != null ? new Prisma.Decimal(input.washPrice) : input.washPrice === null ? null : undefined,
        extensionRate1To3Hours: input.extensionRate1To3Hours != null ? new Prisma.Decimal(input.extensionRate1To3Hours) : input.extensionRate1To3Hours === null ? null : undefined,
        extensionRate4To5Hours: input.extensionRate4To5Hours != null ? new Prisma.Decimal(input.extensionRate4To5Hours) : input.extensionRate4To5Hours === null ? null : undefined,
        kmPenaltyPerKm: input.kmPenaltyPerKm != null ? new Prisma.Decimal(input.kmPenaltyPerKm) : input.kmPenaltyPerKm === null ? null : undefined,
        fuelPrice:
          input.fuelPrice !== undefined && input.fuelPrice !== null
            ? new Prisma.Decimal(input.fuelPrice)
            : undefined,
        photoUrl: input.photoUrl ?? undefined,
        transmission: input.transmission ?? undefined,
        thirdPathEligible: input.thirdPathEligible,
        suitableForTrocha: input.suitableForTrocha !== undefined ? input.suitableForTrocha : undefined,
        rateNormal:
          input.rateNormal !== undefined && input.rateNormal !== null
            ? new Prisma.Decimal(input.rateNormal)
            : undefined,
        ratePlus:
          input.ratePlus !== undefined && input.ratePlus !== null
            ? new Prisma.Decimal(input.ratePlus)
            : undefined,
        rateLibre:
          input.rateLibre !== undefined && input.rateLibre !== null
            ? new Prisma.Decimal(input.rateLibre)
            : undefined,
        fuelPenaltyPerLine:
          input.fuelPenaltyPerLine !== undefined && input.fuelPenaltyPerLine !== null
            ? new Prisma.Decimal(input.fuelPenaltyPerLine)
            : undefined,
        fuelMaxLines: input.fuelMaxLines !== undefined ? input.fuelMaxLines : undefined,
        fuelLevelLinesCapacity: input.fuelMaxLines !== undefined ? input.fuelMaxLines : undefined,
      },
    });

    return toDomain(row);
  }

  async findMaxRecordedRncFuelLines(
    vehicleId: string,
    scope: { organizationId: string; operatingCompanyId: string },
  ): Promise<number | null> {
    const agg = await this.prisma.vehicleOperationalRecord.aggregate({
      where: {
        vehicleId,
        organizationId: scope.organizationId,
        operatingCompanyId: scope.operatingCompanyId,
        formatType: 'FORMATO_06_RNC',
        fuelLevelLines: { not: null },
      },
      _max: { fuelLevelLines: true },
    });
    return agg._max.fuelLevelLines ?? null;
  }
}
