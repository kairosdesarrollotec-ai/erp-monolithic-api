/** 18-dic-2026: transmision del vehiculo (null = aun no informada en vehiculos anteriores). */
export type VehicleTransmission = 'MANUAL' | 'AUTOMATIC';
export const VEHICLE_TRANSMISSIONS: readonly VehicleTransmission[] = ['MANUAL', 'AUTOMATIC'];

export type VehicleStatus = 'AVAILABLE' | 'RENTED' | 'MAINTENANCE' | 'OUT_OF_SERVICE';

export interface FleetVehicle {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId?: string | null;
  plate: string;
  brand: string;
  model: string;
  year?: number | null;
  color?: string | null;
  category?: string | null;
  status: VehicleStatus;
  dailyRate?: number | null;
  depositMinimum?: number | null;
  /** Pasajeros que admite el vehiculo (1..60); tope de acompanantes del alquiler. */
  passengerCapacity?: number | null;
  /** Numero de asientos segun tarjeta de propiedad (>= passengerCapacity). */
  seatCount?: number | null;
  /** URL del video 360 del vehiculo (Flota); lo usa el personal para enviarlo al cliente en reservas remotas. */
  video360Url?: string | null;
  /** Datos que pide la plantilla del contrato (#64/#79); solo Gerencia los edita. */
  chassisSerial?: string | null;
  engineNumber?: string | null;
  bodyType?: string | null;
  /** Codigo interno del vehiculo (V3 de VR-GA-CT-PN-V3-VS.13). */
  internalCode?: string | null;
  /** Kilometraje inicial al registrar el vehiculo. */
  initialOdometerKm?: number | null;
  washPrice?: number | null;
  extensionRate1To3Hours?: number | null;
  extensionRate4To5Hours?: number | null;
  kmPerDay?: number | null;
  kmPenaltyPerKm?: number | null;
  /** Precio del combustible por unidad (PEN); insumo de la multa por combustible (aun no calculada). */
  fuelPrice?: number | null;
  photoUrl?: string | null;
  /** Transmision (MANUAL | AUTOMATIC); null en vehiculos anteriores hasta que Flota la complete. */
  transmission?: VehicleTransmission | null;
  /** DEC-ALQ-THIRDPATH-001: vehiculo "de menor costo relativo" elegible para la tercera via notarial. Solo lo edita Gerencia. */
  thirdPathEligible?: boolean;
  /** DEC-FLT-TROCHA-001: apto para trocha / afirmado */
  suitableForTrocha?: boolean;
  /** Tarifas por plan (DEC-CON-PLANS-001) */
  rateNormal?: number | null;
  ratePlus?: number | null;
  rateLibre?: number | null;
  /** Multa por combustible por linea faltante (PEN) */
  fuelPenaltyPerLine?: number | null;
  /** 2026-12-04: Máximo de líneas del tablero de combustible del vehículo (1..64); null en legados sin RNC. */
  fuelMaxLines?: number | null;
  /** P1 (27-nov-2026, deprecado): alias previo de fuelMaxLines. */
  fuelLevelLinesCapacity?: number | null;
  createdAt: Date;
  createdBy?: string | null;
  createdByName?: string | null;
  updatedAt: Date;
}

/** Origen de un conflicto de disponibilidad (vehicle_commitments vs reservas no terminales). */
export type VehicleConflictSource = 'COMMITMENT' | 'RESERVATION';

/** Disponibilidad de un vehiculo en una ventana [availableFrom, availableTo). */
export interface VehicleAvailability {
  available: boolean;
  conflictFrom?: Date;
  conflictTo?: Date;
  conflictSource?: VehicleConflictSource;
  reason?: string;
  blockingIncidentId?: string;
}

/** Vehiculo del listado; `availability` solo existe cuando se pidio una ventana de fechas. */
export type FleetVehicleWithAvailability = FleetVehicle & {
  availability?: VehicleAvailability;
  operationalAvailable?: boolean;
  operationalBlockReason?: string | null;
  blockingIncidentId?: string;
  /** ISO del vencimiento vigente del FIVI (null si nunca se registró). Solo informativo, no bloquea. */
  fiviDueAt?: string | null;
  fiviStatus?: 'AL_DIA' | 'VENCE_HOY' | 'VENCIDO' | 'SIN_REGISTRO';
  /** 18-dic-2026 (#64/#8): resumen de documentos (tarjeta de propiedad, SOAT, revisión técnica). */
  documentsStatus?: 'AL_DIA' | 'POR_VENCER' | 'VENCIDO' | 'INCOMPLETO';
};

/**
 * O-35: Remueve firmas temporales y tokens de URLs de almacenamiento para persistir
 * únicamente la ruta limpia y canónica del recurso.
 */
export function sanitizeStorageUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const qIdx = trimmed.indexOf('?');
  return qIdx !== -1 ? trimmed.substring(0, qIdx) : trimmed;
}

