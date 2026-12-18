import { normalizeVehicleTemplateData, VEHICLE_TEMPLATE_DATA_KEYS } from '../../domain/vehicle-template-data';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { UpdateVehicleCommand } from './update-vehicle.command';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { FleetVehicle, sanitizeStorageUrl, VEHICLE_TRANSMISSIONS } from '../../domain/vehicle';
import { normalizeVehicleCategory } from '../../domain/vehicle-categories';
import {
  FuelMaxLinesConflictError,
  FuelMaxLinesRequiredError,
  FuelPenaltyPerLineRequiredError,
  isValidFuelMaxLines,
  isValidPassengerCapacity,
  isValidSeatCount,
  VehiclePassengerCapacityRequiredError,
  VehicleSeatCountInvalidError,
} from '../../domain/fleet-errors';

/**
 * Edita los datos descriptivos de un vehiculo (marca, modelo, anio, color,
 * categoria, tarifa diaria, foto y sede asignada).
 *
 * La placa NO es editable aqui: es el identificador natural del vehiculo
 * (unique en el esquema, usada para busqueda/deduplicacion en
 * CreateVehicleHandler) y cambiarla equivaldria a re-matricular el
 * vehiculo. El estado (`status`) tampoco se edita aqui: sigue siendo
 * responsabilidad exclusiva de UpdateVehicleStatusHandler.
 *
 * DEC-FLT-CAP-001: `passengerCapacity` omitido no cambia el valor (un vehiculo anterior con capacidad NULL
 * sigue editable); enviado como `null`, 0 o negativo (fuera de 1..60) se rechaza con 400 PASSENGER_CAPACITY_REQUIRED.
 */
@Injectable()
export class UpdateVehicleHandler {
  constructor(
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly access: FleetAccessService,
    private readonly audit: AuditEventRepositoryPort,
  ) {}

  async execute(command: UpdateVehicleCommand): Promise<FleetVehicle> {
    const { context } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'WRITE',
      { targetBranchId: command.assignedBranchId },
    );

    if (command.passengerCapacity !== undefined && !isValidPassengerCapacity(command.passengerCapacity)) {
      throw new VehiclePassengerCapacityRequiredError();
    }

    // 18-dic-2026: transmision (undefined = no cambia). Mismo permiso WRITE que el resto de datos descriptivos.
    if (command.transmission !== undefined && !VEHICLE_TRANSMISSIONS.includes(command.transmission)) {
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

    if (command.fuelMaxLines !== undefined && !isValidFuelMaxLines(command.fuelMaxLines)) {
      throw new FuelMaxLinesRequiredError();
    }

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
    };

    const existing = await this.vehicles.findById(command.vehicleId, scope);

    if (!existing) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: `El vehículo con ID ${command.vehicleId} no fue encontrado en esta empresa.`,
      });
    }

    // 16-dic-2026: numero de asientos coherente con la capacidad de pasajeros (resultante tras la edicion).
    const effectiveSeats = command.seatCount ?? existing.seatCount ?? null;
    const effectivePassengers = command.passengerCapacity ?? existing.passengerCapacity ?? null;
    if (command.seatCount !== undefined && !isValidSeatCount(command.seatCount)) {
      throw new VehicleSeatCountInvalidError();
    }
    if (effectiveSeats != null && effectivePassengers != null && effectiveSeats < effectivePassengers) {
      throw new VehicleSeatCountInvalidError(
        `El número de asientos (${effectiveSeats}) no puede ser menor que la capacidad de pasajeros (${effectivePassengers}).`,
      );
    }

    // DEC-ALQ-THIRDPATH-001: solo Gerencia (accion FLEET.MANAGE_THIRD_PATH de la matriz ADM-02) cambia la marca.
    const thirdPathChanges =
      command.thirdPathEligible !== undefined && command.thirdPathEligible !== (existing.thirdPathEligible ?? false);
    if (thirdPathChanges) {
      await this.access.authorize(
        { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
        'MANAGE_THIRD_PATH',
      );
    }

    // #64/#79: los datos de la plantilla del contrato solo los cambia Gerencia (mismo permiso que la tercera via).
    const templateData = normalizeVehicleTemplateData(command.templateData);
    const templateChanges = VEHICLE_TEMPLATE_DATA_KEYS.some(
      (key) => templateData[key] !== undefined && templateData[key] !== (existing[key] ?? null),
    );
    if (templateChanges) {
      await this.access.authorize(
        { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
        'MANAGE_THIRD_PATH',
      );
    }

    // 2026-12-04: si se modifica fuelMaxLines, ninguna lectura RNC ya registrada puede quedar fuera de rango (409).
    if (
      command.fuelMaxLines !== undefined &&
      command.fuelMaxLines !== existing.fuelMaxLines &&
      this.vehicles.findMaxRecordedRncFuelLines
    ) {
      const maxRecorded = await this.vehicles.findMaxRecordedRncFuelLines(command.vehicleId, scope);
      if (maxRecorded !== null && command.fuelMaxLines < maxRecorded) {
        throw new FuelMaxLinesConflictError(command.fuelMaxLines, maxRecorded);
      }
    }

    const updated = await this.vehicles.update(command.vehicleId, scope, {
      branchId: command.assignedBranchId?.trim() || existing.branchId,
      brand: (command.brand != null ? command.brand.trim() : existing.brand).toUpperCase(),
      model: (command.model != null ? command.model.trim() : existing.model).toUpperCase(),
      year: command.year,
      color: command.color?.trim().toUpperCase() || null,
      category: normalizeVehicleCategory(command.category) || existing.category,
      dailyRate: command.dailyRate,
      depositMinimum: command.depositMinimum,
      passengerCapacity: command.passengerCapacity,
      seatCount: command.seatCount,
      video360Url: sanitizeStorageUrl(command.video360Url),
      ...templateData,
      transmission: command.transmission,
      fuelPrice: command.fuelPrice,
      photoUrl: sanitizeStorageUrl(command.photoUrl),
      thirdPathEligible: thirdPathChanges ? command.thirdPathEligible : undefined,
      suitableForTrocha: command.suitableForTrocha,
      rateNormal: command.rateNormal,
      ratePlus: command.ratePlus,
      rateLibre: command.rateLibre,
      fuelPenaltyPerLine: command.fuelPenaltyPerLine,
      fuelMaxLines: command.fuelMaxLines,
    });

    // B7: auditoria de quien/cuando edito el vehiculo, con el diff antes/despues de los campos que cambiaron.
    const tracked = [
      'branchId', 'brand', 'model', 'year', 'color', 'category',
      'dailyRate', 'depositMinimum', 'passengerCapacity', 'seatCount', 'video360Url', 'fuelPrice', 'photoUrl', 'thirdPathEligible',
      'transmission', 'suitableForTrocha', 'rateNormal', 'ratePlus', 'rateLibre', 'fuelPenaltyPerLine', 'fuelMaxLines',
      ...VEHICLE_TEMPLATE_DATA_KEYS,
    ] as const;
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of tracked) {
      let before = existing[key] ?? null;
      let after = updated[key] ?? null;
      // O-35: En auditoría guardar solo el object path/URL limpio sin query params ni firma
      if (key === 'photoUrl') {
        if (typeof before === 'string') before = before.split('?')[0];
        if (typeof after === 'string') after = after.split('?')[0];
      }
      if (before !== after) changes[key] = { from: before, to: after };
    }
    await this.audit.recordFleetEvent({
      organizationId: context.organizationId,
      actorUserId: command.firebaseUid,
      vehicleId: command.vehicleId,
      action: 'VEHICLE_UPDATED',
      changes,
    });
    return updated;
  }
}
