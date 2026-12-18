import { DomainBadRequestError, DomainConflictError, DomainUnprocessableError } from '../../../common/domain/domain-errors';

export class VehiclePlateAlreadyExistsError extends DomainConflictError {
  readonly code = 'VEHICLE_PLATE_ALREADY_EXISTS';

  constructor(plate: string) {
    super(`Ya existe un vehículo registrado con la placa ${plate}.`);
  }
}

/**
 * HU-15 / SDD §12.1: Bloqueo de puesta fuera de servicio (baja) de vehículo con contrato/reserva activa o compromiso vigente.
 */
export class VehicleHasActiveCommitmentError extends DomainUnprocessableError {
  readonly code = 'VEHICLE_HAS_ACTIVE_COMMITMENT';

  constructor(detail?: string) {
    super(detail ?? 'No se puede poner fuera de servicio el vehículo: tiene alquileres activos, reservas confirmadas o compromisos vigentes.');
  }
}

/**
 * DEC-FLT-CAP-001 (G-05): la capacidad de pasajeros es obligatoria al registrar un vehiculo y no puede
 * vaciarse al editar. Los vehiculos existentes sin capacidad (NULL) siguen editables mientras no se envie
 * `passengerCapacity: null` de forma explicita.
 */
/** Respuestas 2026-10-20 #3: la capacidad es siempre > 0 (entero 1..60); 0 y negativos tampoco son validos. */
export function isValidPassengerCapacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 60;
}

/** 16-dic-2026: numero de asientos valido (entero 1..60). */
export function isValidSeatCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 60;
}

/** 16-dic-2026: la capacidad de pasajeros no puede superar el numero de asientos de la tarjeta de propiedad. */
export class VehicleSeatCountInvalidError extends DomainBadRequestError {
  readonly code = 'VEHICLE_SEAT_COUNT_INVALID';

  constructor(detail = 'El número de asientos debe ser un entero entre 1 y 60 y no puede ser menor que la capacidad de pasajeros.') {
    super(detail);
  }
}

export class VehiclePassengerCapacityRequiredError extends DomainBadRequestError {
  readonly code = 'PASSENGER_CAPACITY_REQUIRED';

  constructor() {
    super('La capacidad de pasajeros del vehículo es obligatoria (entero entre 1 y 60).');
  }
}

/**
 * DEC-FLT-FUEL-001 (07-nov-2026): el precio por línea de combustible es obligatorio
 * y debe ser mayor a 0 al crear y editar vehículos en Flota.
 */
export class FuelPenaltyPerLineRequiredError extends DomainUnprocessableError {
  readonly code = 'FUEL_PENALTY_PER_LINE_REQUIRED';

  constructor(message = 'El precio por línea de combustible es obligatorio y debe ser mayor a 0.') {
    super(message);
  }
}

export const MAX_FUEL_LINES = 64;

/** 2026-12-04: máximo de líneas del tablero de combustible (entero 1..64). */
export function isValidFuelMaxLines(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_FUEL_LINES;
}

export class FuelMaxLinesRequiredError extends DomainUnprocessableError {
  readonly code = 'FUEL_MAX_LINES_REQUIRED';

  constructor(
    message = `El máximo de líneas del medidor de combustible (fuelMaxLines) es obligatorio y debe ser un entero entre 1 y ${MAX_FUEL_LINES}.`,
    meta?: { vehicleId?: string; plate?: string; missingField?: string },
  ) {
    super(message, { retryable: false, ...(meta ?? {}) });
  }
}

export class FuelLinesOutOfRangeError extends DomainUnprocessableError {
  readonly code = 'FUEL_LINES_OUT_OF_RANGE';

  constructor(value: unknown, maxLines: number) {
    super(
      `El nivel de combustible ingresado (${String(value)}) está fuera de rango. Debe ser un entero entre 0 y ${maxLines} líneas para este vehículo.`,
      { fuelMaxLines: maxLines, fuelLevelLines: value, retryable: false },
    );
  }
}

export class FuelMaxLinesConflictError extends DomainConflictError {
  readonly code = 'FUEL_MAX_LINES_CONFLICT';

  constructor(requestedMaxLines: number, maxRecordedLines: number) {
    super(
      `No se puede cambiar el máximo de líneas a ${requestedMaxLines} porque el vehículo ya tiene lecturas RNC registradas de hasta ${maxRecordedLines} líneas.`,
      { requestedFuelMaxLines: requestedMaxLines, maxRecordedFuelLines: maxRecordedLines, retryable: false },
    );
  }
}

export class ReturnOdometerBelowDeliveryError extends DomainUnprocessableError {
  readonly code = 'RETURN_ODOMETER_BELOW_DELIVERY';

  constructor(returnOdometerKm: number, deliveryOdometerKm: number) {
    super(
      `El kilometraje del RNC de devolución (${returnOdometerKm} km) no puede ser menor al kilometraje registrado en la entrega (${deliveryOdometerKm} km).`,
      { returnOdometerKm, deliveryOdometerKm, retryable: false },
    );
  }
}

/**
 * 18-dic-2026 (#64/#8): SOAT o revisión técnica vencidos bloquean la entrega del vehículo.
 * Un documento FALTANTE (aún no cargado) NO bloquea: producción todavía no tiene los documentos cargados.
 */
export class VehicleDocumentExpiredError extends DomainUnprocessableError {
  readonly code = 'VEHICLE_DOCUMENT_EXPIRED';

  constructor(
    detail: string,
    meta?: { vehicleId?: string; documents?: Array<{ type: string; expiresAt: string }> },
  ) {
    super(detail, { retryable: false, ...(meta ?? {}) });
  }
}

export class VehicleDocumentExpiryRequiredError extends DomainBadRequestError {
  readonly code = 'VEHICLE_DOCUMENT_EXPIRY_REQUIRED';

  constructor(label: string) {
    super(`La fecha de vencimiento es obligatoria para ${label}.`);
  }
}

export class VehicleDocumentExpiryInvalidError extends DomainBadRequestError {
  readonly code = 'VEHICLE_DOCUMENT_EXPIRY_INVALID';

  constructor() {
    super('La fecha de vencimiento debe tener el formato AAAA-MM-DD, ser una fecha real y estar entre los años 2000 y 2100.');
  }
}

export class VehicleDocumentFileInvalidError extends DomainBadRequestError {
  readonly code = 'VEHICLE_DOCUMENT_FILE_INVALID';

  constructor(detail = 'El documento debe ser PDF, JPG, PNG o WEBP.') {
    super(detail);
  }
}

export class VehicleDocumentTypeInvalidError extends DomainBadRequestError {
  readonly code = 'VEHICLE_DOCUMENT_TYPE_INVALID';

  constructor() {
    super('El tipo de documento debe ser PROPERTY_CARD, SOAT o TECHNICAL_REVIEW.');
  }
}
