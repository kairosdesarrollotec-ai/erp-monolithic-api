/**
 * API-1 / A1 (2-dic-2026): Topes de evidencias del checklist audiovisual (entrega y devolución)
 * y zonas excluidas del conteo del checklist.
 *
 * Las constantes pueden sobreescribirse por variables de entorno:
 * - MAX_CHECKLIST_PHOTOS (default: 35)
 * - MAX_CHECKLIST_VIDEOS (default: 3)
 */
export const MAX_CHECKLIST_PHOTOS = 35;
export const MAX_CHECKLIST_VIDEOS = 3;

export const CHECKLIST_EXCLUDED_ZONES = [
  'ALCOHOL_TEST',
  'MTC',
  'BIOMETRIC_SHEET',
  'RENIEC_RECORD',
  'FUEL_LEVEL',
  'ODOMETER',
] as const;

export function isChecklistExcludedZone(zone: string): boolean {
  return (CHECKLIST_EXCLUDED_ZONES as readonly string[]).includes(zone);
}

export function getMaxChecklistPhotos(): number {
  const raw = process.env.MAX_CHECKLIST_PHOTOS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return MAX_CHECKLIST_PHOTOS;
}

export function getMaxChecklistVideos(): number {
  const raw = process.env.MAX_CHECKLIST_VIDEOS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return MAX_CHECKLIST_VIDEOS;
}
