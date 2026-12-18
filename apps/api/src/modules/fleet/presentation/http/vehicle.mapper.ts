import { FleetVehicle, FleetVehicleWithAvailability, VehicleAvailability } from '../../domain/vehicle';
import { VehicleAvailabilityResponse, VehicleResponse } from './dto/vehicle.response';

export function toAvailabilityResponse(availability: VehicleAvailability): VehicleAvailabilityResponse {
  if (availability.available) return { available: true };
  return {
    available: false,
    conflictFrom: availability.conflictFrom?.toISOString(),
    conflictTo: availability.conflictTo?.toISOString(),
    conflictSource: availability.conflictSource,
    reason: availability.reason,
    blockingIncidentId: availability.blockingIncidentId,
  };
}

export function toVehicleResponse(vehicle: FleetVehicle | FleetVehicleWithAvailability): VehicleResponse {
  const availability = 'availability' in vehicle ? vehicle.availability : undefined;
  const withAvail = vehicle as FleetVehicleWithAvailability;
  const operationalAvailable = 'operationalAvailable' in vehicle ? withAvail.operationalAvailable : undefined;
  const operationalBlockReason = 'operationalBlockReason' in vehicle ? withAvail.operationalBlockReason : undefined;
  const blockingIncidentId = 'blockingIncidentId' in vehicle ? withAvail.blockingIncidentId : undefined;
  const documentsStatus = 'documentsStatus' in vehicle ? withAvail.documentsStatus : undefined;
  return {
    id: vehicle.id,
    organizationId: vehicle.organizationId,
    operatingCompanyId: vehicle.operatingCompanyId,
    branchId: vehicle.branchId ?? null,
    plate: vehicle.plate,
    brand: vehicle.brand,
    model: vehicle.model,
    year: vehicle.year ?? null,
    color: vehicle.color ?? null,
    category: vehicle.category ?? null,
    status: vehicle.status,
    dailyRate: vehicle.dailyRate ?? null,
    depositMinimum: vehicle.depositMinimum ?? null,
    passengerCapacity: vehicle.passengerCapacity ?? null,
    seatCount: vehicle.seatCount ?? null,
    video360Url: vehicle.video360Url ?? null,
    chassisSerial: vehicle.chassisSerial ?? null,
    engineNumber: vehicle.engineNumber ?? null,
    bodyType: vehicle.bodyType ?? null,
    internalCode: vehicle.internalCode ?? null,
    initialOdometerKm: vehicle.initialOdometerKm ?? null,
    kmPerDay: vehicle.kmPerDay ?? null,
    washPrice: vehicle.washPrice ?? null,
    extensionRate1To3Hours: vehicle.extensionRate1To3Hours ?? null,
    extensionRate4To5Hours: vehicle.extensionRate4To5Hours ?? null,
    kmPenaltyPerKm: vehicle.kmPenaltyPerKm ?? null,
    fuelPrice: vehicle.fuelPrice ?? null,
    photoUrl: vehicle.photoUrl ?? null,
    transmission: vehicle.transmission ?? null,
    thirdPathEligible: vehicle.thirdPathEligible ?? false,
    suitableForTrocha: vehicle.suitableForTrocha ?? false,
    rateNormal: vehicle.rateNormal ?? null,
    ratePlus: vehicle.ratePlus ?? null,
    rateLibre: vehicle.rateLibre ?? null,
    fuelPenaltyPerLine: vehicle.fuelPenaltyPerLine ?? null,
    fuelMaxLines: vehicle.fuelMaxLines ?? null,
    fuelMaxLinesMissing: vehicle.fuelMaxLines === null || vehicle.fuelMaxLines === undefined,
    fuelLevelLinesCapacity: vehicle.fuelMaxLines ?? vehicle.fuelLevelLinesCapacity ?? null,
    operationalAvailable,
    operationalBlockReason,
    blockingIncidentId,
    ...('fiviStatus' in vehicle ? { fiviDueAt: withAvail.fiviDueAt ?? null, fiviStatus: withAvail.fiviStatus } : {}),
    ...(documentsStatus ? { documentsStatus } : {}),
    createdAt: vehicle.createdAt.toISOString(),
    updatedAt: vehicle.updatedAt.toISOString(),
    ...(availability ? { availability: toAvailabilityResponse(availability) } : {}),
  };
}
