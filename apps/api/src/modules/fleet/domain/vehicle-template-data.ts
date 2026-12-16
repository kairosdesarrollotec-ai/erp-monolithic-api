/**
 * Datos del vehiculo que pide la plantilla del contrato (backlog #64/#79, 16-dic-2026).
 * Todos son opcionales; solo Gerencia los edita (accion FLEET.MANAGE_THIRD_PATH) y cada cambio queda en auditoria.
 */
export interface VehicleTemplateData {
  chassisSerial?: string | null;
  engineNumber?: string | null;
  bodyType?: string | null;
  internalCode?: string | null;
  initialOdometerKm?: number | null;
  washPrice?: number | null;
  extensionRate1To3Hours?: number | null;
  extensionRate4To5Hours?: number | null;
  kmPerDay?: number | null;
  kmPenaltyPerKm?: number | null;
}

export const VEHICLE_TEMPLATE_DATA_KEYS = [
  'chassisSerial',
  'engineNumber',
  'bodyType',
  'internalCode',
  'initialOdometerKm',
  'washPrice',
  'extensionRate1To3Hours',
  'extensionRate4To5Hours',
  'kmPerDay',
  'kmPenaltyPerKm',
] as const;

const UPPERCASE_KEYS = new Set<string>(['chassisSerial', 'engineNumber', 'internalCode']);

/** Recorta textos, pasa serie/motor/codigo interno a mayusculas y deja los vacios como `null`; `undefined` = no cambia. */
export function normalizeVehicleTemplateData(data?: VehicleTemplateData): VehicleTemplateData {
  const out: Record<string, string | number | null> = {};
  if (!data) return out;
  for (const key of VEHICLE_TEMPLATE_DATA_KEYS) {
    const value = data[key];
    if (value === undefined) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      out[key] = trimmed === '' ? null : UPPERCASE_KEYS.has(key) ? trimmed.toUpperCase() : trimmed;
    } else {
      out[key] = value;
    }
  }
  return out as VehicleTemplateData;
}

/** true si el comando trae al menos un dato de plantilla (para exigir permiso de Gerencia solo cuando cambia algo). */
export function hasVehicleTemplateData(data?: VehicleTemplateData): boolean {
  return !!data && VEHICLE_TEMPLATE_DATA_KEYS.some((key) => data[key] !== undefined);
}

/** Extrae del cuerpo de la peticion solo los datos de plantilla presentes (los ausentes quedan `undefined`). */
export function pickVehicleTemplateData(source: VehicleTemplateData): VehicleTemplateData {
  const out: Record<string, string | number | null | undefined> = {};
  for (const key of VEHICLE_TEMPLATE_DATA_KEYS) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out as VehicleTemplateData;
}
