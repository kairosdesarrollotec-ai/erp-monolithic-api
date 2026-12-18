import { calendarDateToString, formatLimaDMY, limaDateStartToUtc } from '../../../common/time/lima-time';

/**
 * 18-dic-2026 (#64/#8, REQ-VR-28): documentos del vehículo cargados en Flota.
 * Tarjeta de propiedad, SOAT y revisión técnica, cada uno con archivo y (SOAT/revisión) fecha de vencimiento.
 */
export const VEHICLE_DOCUMENT_TYPES = ['PROPERTY_CARD', 'SOAT', 'TECHNICAL_REVIEW'] as const;
export type VehicleDocumentTypeValue = (typeof VEHICLE_DOCUMENT_TYPES)[number];

export const VEHICLE_DOCUMENT_LABELS: Record<VehicleDocumentTypeValue, string> = {
  PROPERTY_CARD: 'Tarjeta de propiedad',
  SOAT: 'SOAT',
  TECHNICAL_REVIEW: 'Revisión técnica',
};

/** SOAT y revisión técnica exigen fecha de vencimiento; la tarjeta de propiedad no vence. */
export const EXPIRY_REQUIRED_TYPES: ReadonlySet<VehicleDocumentTypeValue> = new Set<VehicleDocumentTypeValue>([
  'SOAT',
  'TECHNICAL_REVIEW',
]);

/** Solo un SOAT o una revisión técnica VENCIDOS bloquean la entrega / el alquiler. */
export const BLOCKING_DOCUMENT_TYPES: readonly VehicleDocumentTypeValue[] = ['SOAT', 'TECHNICAL_REVIEW'];

export const DOCUMENT_EXPIRY_WARNING_DAYS = 30;
/** Umbrales de aviso a Gerencia (días que faltan): 30, 15, 7 y el mismo día del vencimiento. */
export const DOCUMENT_ALERT_THRESHOLD_DAYS: readonly number[] = [30, 15, 7, 0];

export const VEHICLE_DOCUMENT_ALLOWED_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type VehicleDocumentContentType = (typeof VEHICLE_DOCUMENT_ALLOWED_CONTENT_TYPES)[number];
export const VEHICLE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export const VEHICLE_DOCUMENT_OBJECT_PREFIX = 'vehicle-documents';

export function isVehicleDocumentType(value: unknown): value is VehicleDocumentTypeValue {
  return typeof value === 'string' && (VEHICLE_DOCUMENT_TYPES as readonly string[]).includes(value);
}

export function isAllowedVehicleDocumentContentType(value: unknown): value is VehicleDocumentContentType {
  return typeof value === 'string' && (VEHICLE_DOCUMENT_ALLOWED_CONTENT_TYPES as readonly string[]).includes(value);
}

export function extensionForContentType(contentType: VehicleDocumentContentType): string {
  switch (contentType) {
    case 'application/pdf':
      return 'pdf';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'jpg';
  }
}

/** `YYYY-MM-DD` real (calendario válido) con año entre 2000 y 2100. */
export function isValidExpiryDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    limaDateStartToUtc(value);
  } catch {
    return false;
  }
  const year = Number(value.slice(0, 4));
  return year >= 2000 && year <= 2100;
}

/**
 * Verifica que el objectUrl pertenezca al prefijo que generó la sesión de subida de ESTE vehículo y empresa
 * (evita registrar archivos de otro tenant o URLs externas).
 */
export function isVehicleDocumentObjectUrlOwned(objectUrl: string, companyId: string, vehicleId: string): boolean {
  const clean = objectUrl.split('?')[0];
  return clean.includes(`/${VEHICLE_DOCUMENT_OBJECT_PREFIX}/${companyId}/${vehicleId}/`);
}

export type VehicleDocumentStatus = 'VIGENTE' | 'POR_VENCER' | 'VENCIDO' | 'FALTANTE';
export type VehicleDocumentsSummary = 'AL_DIA' | 'POR_VENCER' | 'VENCIDO' | 'INCOMPLETO';

/** Días enteros de calendario entre dos fechas `YYYY-MM-DD` (to - from). */
export function calendarDaysBetween(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

export interface DocumentStatusResult {
  status: VehicleDocumentStatus;
  daysToExpire: number | null;
}

/**
 * Estado de un documento según la fecha de HOY en Lima (`todayLima`, YYYY-MM-DD).
 * - sin documento cargado -> FALTANTE
 * - documento sin fecha (tarjeta de propiedad) -> VIGENTE
 * - vence hoy o después: VIGENTE; si faltan ≤ 30 días (incluye hoy = 0) -> POR_VENCER
 * - vencimiento anterior a hoy -> VENCIDO (el día del vencimiento aún es válido; vence al terminar ese día)
 */
export function computeDocumentStatus(
  hasDocument: boolean,
  expiresAtYmd: string | null,
  todayLima: string,
): DocumentStatusResult {
  if (!hasDocument) return { status: 'FALTANTE', daysToExpire: null };
  if (!expiresAtYmd) return { status: 'VIGENTE', daysToExpire: null };
  const days = calendarDaysBetween(todayLima, expiresAtYmd);
  if (days < 0) return { status: 'VENCIDO', daysToExpire: days };
  if (days <= DOCUMENT_EXPIRY_WARNING_DAYS) return { status: 'POR_VENCER', daysToExpire: days };
  return { status: 'VIGENTE', daysToExpire: days };
}

/** Resumen por vehículo: VENCIDO > POR_VENCER > INCOMPLETO > AL_DIA. */
export function summarizeDocumentStatuses(statuses: readonly VehicleDocumentStatus[]): VehicleDocumentsSummary {
  if (statuses.includes('VENCIDO')) return 'VENCIDO';
  if (statuses.includes('POR_VENCER')) return 'POR_VENCER';
  if (statuses.includes('FALTANTE')) return 'INCOMPLETO';
  return 'AL_DIA';
}

export interface VehicleDocumentRowLike {
  type: string;
  expiresAt: Date | null;
}

/** Resumen a partir de las filas existentes (los tipos sin fila cuentan como FALTANTE). */
export function summarizeDocumentRows(rows: readonly VehicleDocumentRowLike[], todayLima: string): VehicleDocumentsSummary {
  const statuses = VEHICLE_DOCUMENT_TYPES.map((type) => {
    const row = rows.find((r) => r.type === type);
    return computeDocumentStatus(
      Boolean(row),
      row?.expiresAt ? calendarDateToString(row.expiresAt) : null,
      todayLima,
    ).status;
  });
  return summarizeDocumentStatuses(statuses);
}

/** Mensaje de bloqueo de entrega: «SOAT vencido el dd/mm/aaaa: no se puede entregar el vehículo». */
export function expiredDocumentMessage(type: VehicleDocumentTypeValue, expiresAt: Date): string {
  const label = VEHICLE_DOCUMENT_LABELS[type];
  return `${label} vencido el ${formatLimaDMY(calendarDateToLimaStartSafe(expiresAt))}: no se puede entregar el vehículo`;
}

function calendarDateToLimaStartSafe(value: Date): Date {
  return limaDateStartToUtc(calendarDateToString(value));
}
