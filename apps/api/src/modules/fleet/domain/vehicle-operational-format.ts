/**
 * Catálogo y especificación de Formatos Operativos 01-09 del ERP KAIROS/VeloxRent.
 * Fuente: ~/ProjectKairos/formatos/ESTRUCTURA_FORMATOS_01-09.md
 */

export const VEHICLE_OPERATIONAL_FORMATS = [
  'FORMATO_01_FIVI', // Inspección Vehicular Interdiaria
  'FORMATO_02_FIV', // Inspección Vehicular (Entrega/Devolución)
  'FORMATO_03_FITVM', // Inspección Técnica Vehicular Mensual
  'FORMATO_04_FIVUN', // Inspección Técnica Vehicular de Unidad Nueva
  'FORMATO_05_RIO', // Registro de Incidencias y Observaciones
  'FORMATO_06_RNC', // Registro de Nivel de Combustible
  'FORMATO_07_RLV', // Registro de Limpieza Vehicular
  'FORMATO_08_FCKE', // Control de Kit de Emergencia
  'FORMATO_09_MANTENIMIENTO', // Reporte de Mantenimiento
] as const;

export type VehicleOperationalFormatType = (typeof VEHICLE_OPERATIONAL_FORMATS)[number];

export function isValidOperationalFormat(format: string): format is VehicleOperationalFormatType {
  return VEHICLE_OPERATIONAL_FORMATS.includes(format as VehicleOperationalFormatType);
}

/** Periodicidades oficiales de recordatorios (confirmado en prompt R5) */
export const FORMAT_REMINDER_CADENCE_DAYS: Partial<Record<VehicleOperationalFormatType, number>> = {
  FORMATO_01_FIVI: 2, // Interdiaria
  FORMATO_03_FITVM: 30, // Mensual
};

/** Zonas de inspección de Formato 02 (FIV) */
export const FIV_ZONES = [
  'EXTERIORES',
  'LIMPIEZA',
  'KIT',
  'MOTOR_MECANICA',
  'INTERIOR',
  'PARTE_BAJA',
  'DOCUMENTACION_LEGAL',
  'PRUEBA_CONDUCCION',
] as const;

export type FivZone = (typeof FIV_ZONES)[number];

/** Implementos del kit de emergencia de Formato 08 (FCKE) */
export const FCKE_IMPLEMENTS = [
  'fcke_gata_botella',
  'fcke_triangulo',
  'fcke_llaves_mixtas',
  'fcke_cable_bateria',
  'fcke_extintor',
  'fcke_botiquin',
  'fcke_llanta_repuesto',
  'fcke_llave_ruedas',
  'fcke_soga',
] as const;

export type FckeImplement = (typeof FCKE_IMPLEMENTS)[number];

/** Grado de afectación de una observación operativa (T6) */
export const SEVERITY_GRADES = [
  'PENDIENTE_CLASIFICAR',
  'LEVE',
  'MODERADA',
  'GRAVE',
] as const;

export type SeverityGrade = (typeof SEVERITY_GRADES)[number];

export function isValidSeverityGrade(val: string): val is SeverityGrade {
  return SEVERITY_GRADES.includes(val as SeverityGrade);
}
