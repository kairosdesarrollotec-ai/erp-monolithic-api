/**
 * Validación estructural del FIVI (VR-GO-FIVI-VS.07). Réplica de `validateFiviForm` de la web
 * (apps/web/src/app/fleet/operational-formats/fivi-form.ts). Solo se exige cuando `data.horaInicioInspeccion`
 * está presente (formato nuevo); los registros del formato anterior se aceptan sin esta validación.
 * Las observaciones por componente (`observacionesComponentes`) solo se guardan: no se validan ni abren RIO.
 */

export const FIVI_KIT_KEYS = [
  'botiquin',
  'gata',
  'triangulo',
  'extintor',
  'cableBateria',
  'llavesBasicas',
  'llaveRueda',
  'soga',
  'llantaRepuesto',
] as const;

export const FIVI_YES_NO_QUESTION_KEYS = [
  'motorEnciende',
  'luzAdvertenciaEncendida',
  'aceiteAdecuado',
  'fugaFluidos',
  'motorLimpio',
  'refrigeranteAdecuado',
  'radiadorFugas',
  'limpiaparabrisasAgua',
  'bateriaSujeta',
  'bornesFirmes',
  'bateriaSinAnomalias',
  'limpiezaExterior',
  'limpiezaInterior',
  'maleteraLimpia',
  'cinturonesFuncionan',
  'vidriosAsientosElectricos',
  'requiereCombustible',
  'tapaCombustibleAsegurada',
  'disponibleAlquilar',
  'soatVigente',
  'revisionTecnicaVigente',
  'tarjetaPropiedad',
  'adendas10',
] as const;

export const FIVI_NUMERIC_FIELDS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'kilometrajeActual', label: 'kilometraje' },
  { key: 'presionDelanteraIzquierda', label: 'presión delantera izquierda' },
  { key: 'presionDelanteraDerecha', label: 'presión delantera derecha' },
  { key: 'presionPosteriorIzquierda', label: 'presión trasera izquierda' },
  { key: 'presionPosteriorDerecha', label: 'presión trasera derecha' },
];

export const FIVI_REQUIRED_TEXT_FIELDS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'nivelCombustible', label: 'nivel de combustible' },
  { key: 'fraccionTanque', label: 'fracción del tanque' },
];

export const FIVI_KEYS_NUMBERS_KEY = 'llavesBasicasNumeros';

export function isFiviNewFormat(data: Record<string, unknown>): boolean {
  return data.horaInicioInspeccion !== undefined && data.horaInicioInspeccion !== null;
}

const isYesNo = (v: unknown): boolean => v === 'SI' || v === 'NO';
const nonEmptyText = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
const validNumber = (v: unknown): boolean => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0;
  if (typeof v === 'string') return v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
  return false;
};

/** Lista de campos con problema (vacía si el payload nuevo es válido). */
export function findFiviStructureErrors(data: Record<string, unknown>): string[] {
  const invalid: string[] = [];
  for (const key of FIVI_KIT_KEYS) if (!isYesNo(data[key])) invalid.push(key);
  for (const key of FIVI_YES_NO_QUESTION_KEYS) if (!isYesNo(data[key])) invalid.push(key);
  for (const f of FIVI_NUMERIC_FIELDS) if (!validNumber(data[f.key])) invalid.push(f.key);
  for (const f of FIVI_REQUIRED_TEXT_FIELDS) if (!nonEmptyText(data[f.key])) invalid.push(f.key);
  if (data.llavesBasicas === 'SI' && !nonEmptyText(data[FIVI_KEYS_NUMBERS_KEY])) invalid.push(FIVI_KEYS_NUMBERS_KEY);
  return invalid;
}
