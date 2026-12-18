import { VehicleStatus } from '../../../domain/vehicle';

export interface VehicleAvailabilityResponse {
  available: boolean;
  /** Inicio del compromiso/reserva que choca (ISO 8601). Solo si available = false. */
  conflictFrom?: string;
  /** Fin del compromiso/reserva que choca (ISO 8601). Solo si available = false. */
  conflictTo?: string;
  conflictSource?: 'COMMITMENT' | 'RESERVATION';
  reason?: string;
  blockingIncidentId?: string;
}

export interface VehicleResponse {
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
  passengerCapacity?: number | null;
  /** Numero de asientos segun tarjeta de propiedad. */
  seatCount?: number | null;
  /** URL del video 360 del vehiculo (null si aun no se cargo). */
  video360Url?: string | null;
  /** Datos que pide la plantilla del contrato (#64/#79). */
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
  /** Deprecado (16-dic-2026): redundante con fuelPenaltyPerLine; ya no se pide en Flota. */
  fuelPrice?: number | null;
  photoUrl?: string | null;
  /** 18-dic-2026: MANUAL | AUTOMATIC; null si el vehiculo aun no la tiene informada. */
  transmission: 'MANUAL' | 'AUTOMATIC' | null;
  /** DEC-ALQ-THIRDPATH-001: elegible para la tercera via notarial (solo Gerencia lo cambia). */
  thirdPathEligible: boolean;
  suitableForTrocha?: boolean;
  rateNormal?: number | null;
  ratePlus?: number | null;
  rateLibre?: number | null;
  fuelPenaltyPerLine?: number | null;
  /** 2026-12-04: máximo de líneas del medidor de combustible (1..64); null si aún no fue completado en Flota. */
  fuelMaxLines: number | null;
  /** true cuando el vehículo legado no tiene fuelMaxLines configurado (null). */
  fuelMaxLinesMissing: boolean;
  /** Deprecado: alias de fuelMaxLines para compatibilidad transitoria. */
  fuelLevelLinesCapacity?: number | null;
  operationalAvailable?: boolean;
  operationalBlockReason?: string | null;
  blockingIncidentId?: string | null;
  /** 18-dic-2026: vencimiento vigente del FIVI (ISO) o null si nunca se registró; informativo, no bloquea. */
  fiviDueAt?: string | null;
  fiviStatus?: 'AL_DIA' | 'VENCE_HOY' | 'VENCIDO' | 'SIN_REGISTRO';
  /** 18-dic-2026 (#64/#8): solo en GET /fleet/vehicles. VENCIDO si algún documento existente está vencido; POR_VENCER si alguno vence en ≤30 días; INCOMPLETO si falta algún tipo; si no, AL_DIA. */
  documentsStatus?: 'AL_DIA' | 'POR_VENCER' | 'VENCIDO' | 'INCOMPLETO';
  createdAt: string;
  updatedAt: string;
  /** H-N21 (10-dic-2026): solo incluido cuando el actor tiene AUDIT.VIEW_ACTORS (Gerencia / Admin). */
  registradoPor?: { id: string; correo?: string | null; nombre: string } | null;
  registradoEn?: string | null;
  /** Solo presente en GET /fleet/vehicles cuando se envian availableFrom y availableTo. */
  availability?: VehicleAvailabilityResponse;
}

export interface ListVehiclesResponse {
  items: VehicleResponse[];
  total: number;
}
