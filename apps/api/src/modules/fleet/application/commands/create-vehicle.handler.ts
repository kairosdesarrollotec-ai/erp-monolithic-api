import { normalizeVehicleTemplateData } from '../../domain/vehicle-template-data';
import { BadRequestException, Injectable } from '@nestjs/common';
import { CreateVehicleCommand } from './create-vehicle.command';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import {
  FuelMaxLinesRequiredError,
  FuelPenaltyPerLineRequiredError,
  isValidFuelMaxLines,
  isValidPassengerCapacity,
  isValidSeatCount,
  VehiclePassengerCapacityRequiredError,
  VehicleSeatCountInvalidError,
  VehiclePlateAlreadyExistsError,
} from '../../domain/fleet-errors';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { FleetVehicle, sanitizeStorageUrl, VEHICLE_TRANSMISSIONS } from '../../domain/vehicle';
import { normalizeVehicleCategory } from '../../domain/vehicle-categories';

@Injectable()
export class CreateVehicleHandler {
  constructor(
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly access: FleetAccessService,
    private readonly audit: AuditEventRepositoryPort,
  ) {}

  async execute(command: CreateVehicleCommand): Promise<FleetVehicle> {
    const { context } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'WRITE',
      { targetBranchId: command.assignedBranchId },
    );

    // DEC-FLT-CAP-001: la capacidad de pasajeros se pide siempre al registrar (G-05).
    if (!isValidPassengerCapacity(command.passengerCapacity)) {
      throw new VehiclePassengerCapacityRequiredError();
    }

    // 16-dic-2026: numero de asientos opcional; si se informa, no puede ser menor que la capacidad de pasajeros.
    if (command.seatCount != null && (!isValidSeatCount(command.seatCount) || command.seatCount < (command.passengerCapacity as number))) {
      throw new VehicleSeatCountInvalidError();
    }

    // 18-dic-2026: la transmision es opcional en el API (el formulario web la exige en vehiculos nuevos).
    if (command.transmission != null && !VEHICLE_TRANSMISSIONS.includes(command.transmission)) {
      throw new BadRequestException({
        code: 'VEHICLE_TRANSMISSION_INVALID',
        detail: 'La transmisión debe ser MANUAL o AUTOMATIC.',
      });
    }

    // DEC-FLT-FUEL-001: el precio por línea de combustible es obligatorio y debe ser mayor a 0 (07-nov-2026).
    if (
      command.fuelPenaltyPerLine === null ||
      command.fuelPenaltyPerLine === undefined ||
      typeof command.fuelPenaltyPerLine !== 'number' ||
      Number.isNaN(command.fuelPenaltyPerLine) ||
      command.fuelPenaltyPerLine <= 0
    ) {
      throw new FuelPenaltyPerLineRequiredError();
    }

    // 2026-12-04: el máximo de líneas de combustible del tablero es obligatorio al crear (entero 1..64).
    if (!isValidFuelMaxLines(command.fuelMaxLines)) {
      throw new FuelMaxLinesRequiredError();
    }

    const sanitizedPlate = command.plate.trim().toUpperCase();

    const existing = await this.vehicles.findByPlate(sanitizedPlate);
    if (existing) {
      throw new VehiclePlateAlreadyExistsError(sanitizedPlate);
    }

    const created = await this.vehicles.create({
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: command.assignedBranchId?.trim() || command.branchId,
      plate: sanitizedPlate,
      // 16-dic-2026 (reunion Fiorella): textos de catalogo en MAYUSCULAS.
      brand: command.brand.trim().toUpperCase(),
      model: command.model.trim().toUpperCase(),
      year: command.year,
      color: command.color?.trim().toUpperCase() || null,
      category: normalizeVehicleCategory(command.category) || 'SEDAN',
      status: command.status ?? 'AVAILABLE',
      dailyRate: command.dailyRate,
      depositMinimum: command.depositMinimum ?? null,
      passengerCapacity: command.passengerCapacity,
      seatCount: command.seatCount,
      video360Url: sanitizeStorageUrl(command.video360Url),
      ...normalizeVehicleTemplateData(command.templateData),
      transmission: command.transmission,
      fuelPrice: command.fuelPrice ?? null,
      photoUrl: sanitizeStorageUrl(command.photoUrl),
      suitableForTrocha: command.suitableForTrocha ?? false,
      rateNormal: command.rateNormal ?? null,
      ratePlus: command.ratePlus ?? null,
      rateLibre: command.rateLibre ?? null,
      fuelPenaltyPerLine: command.fuelPenaltyPerLine ?? null,
      fuelMaxLines: command.fuelMaxLines,
      createdBy: command.firebaseUid,
    });

    // B7 (Respuestas 2026-10-20/21): auditoria de quien/cuando creo el vehiculo.
    await this.audit.recordFleetEvent({
      organizationId: context.organizationId,
      actorUserId: command.firebaseUid,
      vehicleId: created.id,
      action: 'VEHICLE_CREATED',
      changes: {
        plate: created.plate,
        brand: created.brand,
        model: created.model,
        operatingCompanyId: context.companyId,
        branchId: created.branchId ?? null,
        status: created.status,
        passengerCapacity: created.passengerCapacity ?? null,
        fuelPenaltyPerLine: created.fuelPenaltyPerLine ?? null,
        fuelMaxLines: created.fuelMaxLines ?? null,
        transmission: created.transmission ?? null,
      },
    });
    return created;
  }
}
