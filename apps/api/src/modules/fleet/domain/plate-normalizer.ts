import { DomainBadRequestError } from '../../../common/domain/domain-errors';

export class InvalidVehiclePlateFormatError extends DomainBadRequestError {
  readonly code = 'INVALID_PLATE_FORMAT';

  constructor(rawPlate: string) {
    super(
      `Formato de placa inválido ("${rawPlate}"). Debe tener 3 caracteres (letras o dígitos), guion y 3 dígitos (ej. ABC-123 o A1B-234).`,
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
 * - En las 3 primeras posiciones: `0` → `O` solo si el prefijo es puramente de letras y ceros
 *   (si trae otro dígito, p. ej. `P04`, es un prefijo alfanumérico y se respeta)
 * - En las 3 últimas posiciones (sufijo numérico): `O` → `0`
 * Devuelve la forma con guion `XXX-000` si tiene 6 caracteres alfanuméricos, o la cadena limpia en mayúsculas.
 */
export function normalizePlateForLookup(raw: string): string {
  const compact = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length !== 6) {
    return raw.trim().toUpperCase();
  }
  const prefix = compact.slice(0, 3);
  const lettersPart = /^[A-Z0]{3}$/.test(prefix) ? prefix.replace(/0/g, 'O') : prefix;
  const digitsPart = compact.slice(3, 6).replace(/O/g, '0');
  return `${lettersPart}-${digitsPart}`;
}

/**
 * Normaliza O/0 por posición y exige formato `XXX-000`: 3 caracteres A–Z o 0–9 (placas con prefijo
 * alfanumérico como `P4C-151` son válidas), guion y 3 dígitos 0–9.
 */
export function normalizeAndValidatePlate(raw: string): string {
  const normalized = normalizePlateForLookup(raw);
  if (!/^[A-Z0-9]{3}-[0-9]{3}$/.test(normalized)) {
    throw new InvalidVehiclePlateFormatError(raw);
  }
  return normalized;
}
