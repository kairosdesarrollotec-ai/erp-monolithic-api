import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { GetVehicleQuery } from './get-vehicle.query';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { FleetVehicleWithAvailability } from '../../domain/vehicle';
import { VehicleOperationalAvailabilityService } from '../services/vehicle-operational-availability.service';

@Injectable()
export class GetVehicleHandler {
  constructor(
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly access: FleetAccessService,
    @Optional() private readonly operationalAvailability?: VehicleOperationalAvailabilityService,
  ) {}

  async execute(query: GetVehicleQuery): Promise<FleetVehicleWithAvailability> {
    const { context } = await this.access.authorize(
      { firebaseUid: query.firebaseUid, companyId: query.companyId, branchId: query.branchId },
      'READ',
    );

    const vehicle = await this.vehicles.findById(query.vehicleId, {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
    });

    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: `El vehículo con ID ${query.vehicleId} no fue encontrado en esta empresa.`,
      });
    }

    let operationalAvailable = true;
    let operationalBlockReason: string | null = null;
    let blockingIncidentId: string | undefined = undefined;

    if (this.operationalAvailability) {
      const op = await this.operationalAvailability.checkAvailability(vehicle.id);
      operationalAvailable = op.available;
      operationalBlockReason = op.available ? null : (op.primaryMessage ?? null);
      blockingIncidentId = op.blockingIncidentId;
    }

    return {
      ...vehicle,
      operationalAvailable,
      operationalBlockReason,
      blockingIncidentId,
    };
  }
}
