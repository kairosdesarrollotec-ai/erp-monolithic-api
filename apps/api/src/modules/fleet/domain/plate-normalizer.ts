import { DomainBadRequestError } from '../../../common/domain/domain-errors';

export class InvalidVehiclePlateFormatError extends DomainBadRequestError {
  readonly code = 'INVALID_PLATE_FORMAT';

  constructor(rawPlate: string) {
    super(
      `Formato de placa inválido ("${rawPlate}"). Debe tener 3 letras, guion y 3 dígitos (ej. ABC-123).`,
    );
  }
}

export class VehiclePlateUnchangedError extends DomainBadRequestError {
  readonly code = 'VEHICLE_PLATE_UNCHANGED';

  constructor(plate: string) {
    super(`La nueva placa (${plate}) es igual a la placa actual del vehículo.`);
  }
}

/**
 * Normaliza una placa para búsquedas o comparación tolerante a confusión O/0 según posición:
 * - En las 3 primeras posiciones (prefijo de letras): `0` → `O`
 * - En las 3 últimas posiciones (sufijo numérico): `O` → `0`
 * Devuelve la forma con guion `XXX-000` si tiene 6 caracteres alfanuméricos, o la cadena limpia en mayúsculas.
 */
export function normalizePlateForLookup(raw: string): string {
  const compact = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length !== 6) {
    return raw.trim().toUpperCase();
  }
  const lettersPart = compact.slice(0, 3).replace(/0/g, 'O');
  const digitsPart = compact.slice(3, 6).replace(/O/g, '0');
  return `${lettersPart}-${digitsPart}`;
}

/**
 * Normaliza O/0 por posición y exige formato estricto `XXX-000` (3 letras A–Z + guion + 3 dígitos 0–9).
 */
export function normalizeAndValidatePlate(raw: string): string {
  const normalized = normalizePlateForLookup(raw);
  if (!/^[A-Z]{3}-[0-9]{3}$/.test(normalized)) {
    throw new InvalidVehiclePlateFormatError(raw);
  }
  return normalized;
}
