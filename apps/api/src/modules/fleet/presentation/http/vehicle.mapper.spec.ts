import { toVehicleResponse } from './vehicle.mapper';
import { FleetVehicle } from '../../domain/vehicle';

describe('toVehicleResponse', () => {
  it('convierte FleetVehicle a VehicleResponse serializable', () => {
    const vehicle: FleetVehicle = {
      id: 'v-1',
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      branchId: 'b-1',
      plate: 'ABC-123',
      brand: 'Toyota',
      model: 'Hilux',
      year: 2024,
      color: 'Gris',
      category: 'PICKUP',
      status: 'AVAILABLE',
      dailyRate: 250,
      photoUrl: 'https://storage.googleapis.com/test-bucket/vehicle-photos/hilux.jpg',
      createdAt: new Date('2026-09-28T10:00:00.000Z'),
      updatedAt: new Date('2026-09-28T10:00:00.000Z'),
    };

    const res = toVehicleResponse(vehicle);

    expect(res).toEqual({
      id: 'v-1',
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      branchId: 'b-1',
      plate: 'ABC-123',
      brand: 'Toyota',
      model: 'Hilux',
      year: 2024,
      color: 'Gris',
      category: 'PICKUP',
      status: 'AVAILABLE',
      dailyRate: 250,
      photoUrl: 'https://storage.googleapis.com/test-bucket/vehicle-photos/hilux.jpg',
      depositMinimum: null,
      passengerCapacity: null,
      fuelPrice: null,
      thirdPathEligible: false,
      transmission: null,
      suitableForTrocha: false,
      rateNormal: null,
      ratePlus: null,
      seatCount: null,
      video360Url: null,
      chassisSerial: null,
      engineNumber: null,
      bodyType: null,
      internalCode: null,
      initialOdometerKm: null,
      washPrice: null,
      extensionRate1To3Hours: null,
      extensionRate4To5Hours: null,
      kmPerDay: null,
      kmPenaltyPerKm: null,
      rateLibre: null,
      fuelPenaltyPerLine: null,
      fuelMaxLines: null,
      fuelMaxLinesMissing: true,
      fuelLevelLinesCapacity: null,
      operationalAvailable: undefined,
      operationalBlockReason: undefined,
      blockingIncidentId: undefined,
      createdAt: '2026-09-28T10:00:00.000Z',
      updatedAt: '2026-09-28T10:00:00.000Z',
    });
  });

  it('marca fuelMaxLinesMissing en false cuando fuelMaxLines está definido', () => {
    const res = toVehicleResponse({
      id: 'v-2',
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      plate: 'QAB-200',
      brand: 'Kia',
      model: 'Rio',
      status: 'AVAILABLE',
      fuelMaxLines: 12,
      createdAt: new Date('2026-09-28T10:00:00.000Z'),
      updatedAt: new Date('2026-09-28T10:00:00.000Z'),
    });
    expect(res.fuelMaxLines).toBe(12);
    expect(res.fuelMaxLinesMissing).toBe(false);
  });
});

describe('toVehicleResponse - availability', () => {
  const base: FleetVehicle = {
    id: 'v-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    plate: 'ABC-123',
    brand: 'Toyota',
    model: 'Hilux',
    status: 'AVAILABLE',
    createdAt: new Date('2026-09-28T10:00:00.000Z'),
    updatedAt: new Date('2026-09-28T10:00:00.000Z'),
  };

  it('no incluye availability si el vehículo no la trae', () => {
    expect(toVehicleResponse(base)).not.toHaveProperty('availability');
  });

  it('available true no lleva campos de conflicto', () => {
    expect(toVehicleResponse({ ...base, availability: { available: true } }).availability).toEqual({ available: true });
  });

  it('serializa el conflicto a ISO 8601', () => {
    const res = toVehicleResponse({
      ...base,
      availability: {
        available: false,
        conflictFrom: new Date('2026-10-22T00:00:00.000Z'),
        conflictTo: new Date('2026-10-28T00:00:00.000Z'),
        conflictSource: 'RESERVATION',
      },
    });
    expect(res.availability).toEqual({
      available: false,
      conflictFrom: '2026-10-22T00:00:00.000Z',
      conflictTo: '2026-10-28T00:00:00.000Z',
      conflictSource: 'RESERVATION',
    });
  });

  it('incluye operationalAvailable, operationalBlockReason y availability.reason cuando existen', () => {
    const res = toVehicleResponse({
      ...base,
      operationalAvailable: false,
      operationalBlockReason: 'Formato 01 vencido',
      availability: {
        available: false,
        reason: 'Formato 01 vencido',
      },
    });
    expect(res.operationalAvailable).toBe(false);
    expect(res.operationalBlockReason).toBe('Formato 01 vencido');
    expect(res.availability?.reason).toBe('Formato 01 vencido');
  });

  it('devuelve la transmisión del vehículo (18-dic-2026)', () => {
    const base: FleetVehicle = {
      id: 'v-2', organizationId: 'org-1', operatingCompanyId: 'comp-1', plate: 'XYZ-789', brand: 'Kia', model: 'Rio',
      status: 'AVAILABLE', transmission: 'AUTOMATIC',
      createdAt: new Date('2026-12-18T10:00:00.000Z'), updatedAt: new Date('2026-12-18T10:00:00.000Z'),
    };
    expect(toVehicleResponse(base).transmission).toBe('AUTOMATIC');
  });
});
