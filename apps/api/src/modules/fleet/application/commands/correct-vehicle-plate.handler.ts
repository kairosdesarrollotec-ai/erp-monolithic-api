import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import type { FleetVehicle } from '../../domain/vehicle';
import { VehicleHasActiveCommitmentError, VehiclePlateAlreadyExistsError } from '../../domain/fleet-errors';
import { normalizeAndValidatePlate, VehiclePlateUnchangedError } from '../../domain/plate-normalizer';

export interface CorrectVehiclePlateCommand {
  firebaseUid: string;
  vehicleId: string;
  companyId: string;
  branchId: string;
  plate: string;
  reason: string;
}

/**
 * A3 (H2): corrección controlada de placa de vehículo con permiso específico `FLEET.CORRECT_PLATE`,
 * normalización O/0 según posición + formato `XXX-000`, unicidad por organización, bloqueo si existe
 * alquiler activo y auditoría completa (placa anterior, nueva, motivo, actor y fecha).
 */
@Injectable()
export class CorrectVehiclePlateHandler {
  constructor(
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly access: FleetAccessService,
    private readonly audit: AuditEventRepositoryPort,
    private readonly prisma: PrismaService,
  ) {}

  async execute(command: CorrectVehiclePlateCommand): Promise<FleetVehicle> {
    const { context, scope } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'CORRECT_PLATE',
    );

    const vehicleScope = { organizationId: scope.organizationId, operatingCompanyId: scope.operatingCompanyId };
    const existing = await this.vehicles.findById(command.vehicleId, vehicleScope);
    if (!existing) {
      throw new NotFoundException('Vehículo no encontrado.');
    }

    if (existing.branchId && existing.branchId !== context.branchId) {
      await this.access.authorize(
        { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
        'CORRECT_PLATE',
        { targetBranchId: existing.branchId },
      );
    }

    const normalizedPlate = normalizeAndValidatePlate(command.plate);
    if (normalizedPlate === existing.plate) {
      throw new VehiclePlateUnchangedError(normalizedPlate);
    }

    const cleanReason = command.reason.trim();

    const activeRental = await this.prisma.rental.findFirst({
      where: {
        vehicleId: existing.id,
        status: { in: ['ACTIVE', 'RETURN_IN_PROGRESS'] },
      },
      select: { id: true },
    });
    if (activeRental) {
      throw new VehicleHasActiveCommitmentError(
        'No se puede corregir la placa porque el vehículo tiene un alquiler activo.',
      );
    }

    const duplicate = await this.prisma.vehicle.findFirst({
      where: {
        organizationId: scope.organizationId,
        plate: normalizedPlate,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new VehiclePlateAlreadyExistsError(normalizedPlate);
    }

    const correctedAt = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.vehicle.update({
          where: { id: existing.id },
          data: { plate: normalizedPlate },
        });
        await this.audit.recordFleetEvent(
          {
            organizationId: scope.organizationId,
            actorUserId: command.firebaseUid,
            vehicleId: existing.id,
            action: 'VEHICLE_PLATE_CORRECTED',
            changes: {
              plate: { from: existing.plate, to: normalizedPlate },
              reason: cleanReason,
              correctedBy: command.firebaseUid,
              correctedAt: correctedAt.toISOString(),
            },
          },
          tx,
        );
      });
    } catch (error: unknown) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new VehiclePlateAlreadyExistsError(normalizedPlate);
      }
      throw error;
    }

    const refreshed = await this.vehicles.findById(existing.id, vehicleScope);
    return refreshed ?? { ...existing, plate: normalizedPlate };
  }
}
