import { FleetVehicle, VehicleConflictSource, VehicleStatus, VehicleTransmission } from '../../domain/vehicle';

export interface CreateVehicleInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId?: string | null;
  plate: string;
  brand: string;
  model: string;
  year?: number | null;
  color?: string | null;
  category?: string | null;
  status?: VehicleStatus;
  dailyRate?: number | null;
  depositMinimum?: number | null;
  passengerCapacity: number;
  seatCount?: number | null;
  video360Url?: string | null;
  chassisSerial?: string | null;
  engineNumber?: string | null;
  bodyType?: string | null;
  internalCode?: string | null;
  initialOdometerKm?: number | null;
  kmPerDay?: number | null;
  washPrice?: number | null;
  extensionRate1To3Hours?: number | null;
  extensionRate4To5Hours?: number | null;
  kmPenaltyPerKm?: number | null;
  fuelPrice?: number | null;
  photoUrl?: string | null;
  transmission?: VehicleTransmission | null;
  suitableForTrocha?: boolean;
  rateNormal?: number | null;
  ratePlus?: number | null;
  rateLibre?: number | null;
  fuelPenaltyPerLine?: number | null;
  fuelMaxLines?: number | null;
  createdBy?: string | null;
  createdByName?: string | null;
}

export interface UpdateVehicleInput {
  branchId?: string | null;
  brand: string;
  model: string;
  year?: number | null;
  color?: string | null;
  category?: string | null;
  dailyRate?: number | null;
  depositMinimum?: number | null;
  passengerCapacity?: number | null;
  seatCount?: number | null;
  video360Url?: string | null;
  chassisSerial?: string | null;
  engineNumber?: string | null;
  bodyType?: string | null;
  internalCode?: string | null;
  initialOdometerKm?: number | null;
  kmPerDay?: number | null;
  washPrice?: number | null;
  extensionRate1To3Hours?: number | null;
  extensionRate4To5Hours?: number | null;
  kmPenaltyPerKm?: number | null;
  fuelPrice?: number | null;
  photoUrl?: string | null;
  transmission?: VehicleTransmission | null;
  thirdPathEligible?: boolean;
  suitableForTrocha?: boolean;
  rateNormal?: number | null;
  ratePlus?: number | null;
  rateLibre?: number | null;
  fuelPenaltyPerLine?: number | null;
  fuelMaxLines?: number | null;
}

export interface ListVehiclesFilters {
  organizationId: string;
  operatingCompanyId: string;
  branchId?: string;
  status?: VehicleStatus;
  /** Solo vehiculos con esa transmision; los de transmision nula NO coinciden. */
  transmission?: VehicleTransmission;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface VehicleWindowConflict {
  vehicleId: string;
  from: Date;
  to: Date;
  source: VehicleConflictSource;
}

export abstract class FleetVehicleRepositoryPort {
  /**
   * Primer conflicto por vehiculo en [from, to) (commitments ACTIVE|CONSOLIDATED
   * y reservas no terminales), en lote: una query por fuente. Los vehiculos
   * libres no aparecen en el mapa.
   */
  abstract findConflicts(
    vehicleIds: readonly string[],
    from: Date,
    to: Date,
    options?: { quoteByDate?: boolean },
  ): Promise<Map<string, VehicleWindowConflict>>;
  abstract create(input: CreateVehicleInput): Promise<FleetVehicle>;
  abstract findById(
    id: string,
    scope: { organizationId: string; operatingCompanyId: string },
  ): Promise<FleetVehicle | null>;
  abstract findByPlate(plate: string): Promise<FleetVehicle | null>;
  abstract list(
    filters: ListVehiclesFilters,
  ): Promise<{ items: FleetVehicle[]; total: number }>;
  abstract updateStatus(
    id: string,
    scope: { organizationId: string; operatingCompanyId: string },
    status: VehicleStatus,
  ): Promise<FleetVehicle>;
  abstract update(
    id: string,
    scope: { organizationId: string; operatingCompanyId: string },
    input: UpdateVehicleInput,
  ): Promise<FleetVehicle>;
  abstract findMaxRecordedRncFuelLines?(
    vehicleId: string,
    scope: { organizationId: string; operatingCompanyId: string },
  ): Promise<number | null>;
}
