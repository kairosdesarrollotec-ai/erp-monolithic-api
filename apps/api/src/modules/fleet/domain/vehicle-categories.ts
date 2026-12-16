export interface VehicleCategoryOption {
  code: VehicleCategoryCode;
  label: string;
}

/**
 * Bloque G (15-dic-2026): catálogo centralizado de tipos/categorías de vehículo en Flota.
 * Códigos técnicos en mayúsculas sin tilde; etiquetas visibles en español exacto.
 */
export const VEHICLE_CATEGORY_CODES = [
  'SEDAN',
  'SUV',
  'PICKUP',
  'HATCHBACK',
  'VAN',
  'MINIVAN',
  'COMPACTO',
  'MULTIPROPOSITO',
] as const;

export type VehicleCategoryCode = (typeof VEHICLE_CATEGORY_CODES)[number];

export const VEHICLE_CATEGORY_CATALOG: readonly VehicleCategoryOption[] = [
  { code: 'SEDAN', label: 'Sedán' },
  { code: 'SUV', label: 'SUV' },
  { code: 'PICKUP', label: 'Pick-up' },
  { code: 'HATCHBACK', label: 'Hatchback' },
  { code: 'VAN', label: 'Van' },
  { code: 'MINIVAN', label: 'Miniván' },
  { code: 'COMPACTO', label: 'Compacto' },
  { code: 'MULTIPROPOSITO', label: 'Multipropósito' },
];

export const VEHICLE_CATEGORY_LABELS: Readonly<Record<VehicleCategoryCode, string>> = {
  SEDAN: 'Sedán',
  SUV: 'SUV',
  PICKUP: 'Pick-up',
  HATCHBACK: 'Hatchback',
  VAN: 'Van',
  MINIVAN: 'Miniván',
  COMPACTO: 'Compacto',
  MULTIPROPOSITO: 'Multipropósito',
};

export function normalizeVehicleCategory(raw?: string | null): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return trimmed.toUpperCase();
}
