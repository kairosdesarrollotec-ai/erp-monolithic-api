/**
 * Reunión 21-dic-2026 (urgente): metadatos de captura de una evidencia tomada con la cámara del dispositivo
 * (fecha/hora, ubicación y origen). Todos los campos son opcionales: las evidencias subidas desde galería o
 * registradas antes de este cambio quedan sin captura (`null`).
 */
export const EVIDENCE_CAPTURE_SOURCES = ['CAMERA', 'GALLERY'] as const;
export type EvidenceCaptureSource = (typeof EVIDENCE_CAPTURE_SOURCES)[number];

export interface EvidenceCaptureInput {
  capturedAt?: Date | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  source?: EvidenceCaptureSource | null;
}

export interface EvidenceCaptureMetadata {
  capturedAt: Date | null;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  source: EvidenceCaptureSource | null;
}

export interface EvidenceCaptureResponse {
  capturedAt: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  source: EvidenceCaptureSource | null;
}

/** Columnas planas de captura tal como se guardan en `rental_evidence` / `return_evidence`. */
export interface EvidenceCaptureColumns {
  capturedAt: Date | null;
  captureLatitude: number | null;
  captureLongitude: number | null;
  captureAccuracyM: number | null;
  captureSource: string | null;
}

/** Tolerancia para relojes de dispositivo ligeramente adelantados respecto al servidor. */
export const CAPTURE_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export class EvidenceCaptureInvalidError extends Error {
  constructor(public readonly detail: string) {
    super(detail);
  }
}

/** Normaliza la captura recibida; lanza si latitud/longitud vienen incompletas o la fecha está en el futuro. */
export function normalizeEvidenceCapture(
  input: EvidenceCaptureInput | undefined | null,
  now: Date,
): EvidenceCaptureMetadata | null {
  if (!input) return null;
  const capturedAt = input.capturedAt ?? null;
  const latitude = input.latitude ?? null;
  const longitude = input.longitude ?? null;
  const accuracyMeters = input.accuracyMeters ?? null;
  const source = input.source ?? null;
  if (capturedAt === null && latitude === null && longitude === null && accuracyMeters === null && source === null) {
    return null;
  }
  if ((latitude === null) !== (longitude === null)) {
    throw new EvidenceCaptureInvalidError('La ubicación de captura requiere latitud y longitud juntas.');
  }
  if (capturedAt && capturedAt.getTime() > now.getTime() + CAPTURE_FUTURE_TOLERANCE_MS) {
    throw new EvidenceCaptureInvalidError('La fecha de captura no puede estar en el futuro.');
  }
  return { capturedAt, latitude, longitude, accuracyMeters, source };
}

export function captureToColumns(capture: EvidenceCaptureMetadata | null | undefined): EvidenceCaptureColumns {
  return {
    capturedAt: capture?.capturedAt ?? null,
    captureLatitude: capture?.latitude ?? null,
    captureLongitude: capture?.longitude ?? null,
    captureAccuracyM: capture?.accuracyMeters ?? null,
    captureSource: capture?.source ?? null,
  };
}

export function captureFromColumns(rowLike: object): EvidenceCaptureMetadata | null {
  const row = rowLike as Partial<EvidenceCaptureColumns>;
  const capturedAt = row.capturedAt ?? null;
  const latitude = row.captureLatitude ?? null;
  const longitude = row.captureLongitude ?? null;
  const accuracyMeters = row.captureAccuracyM ?? null;
  const source = (row.captureSource ?? null) as EvidenceCaptureSource | null;
  if (capturedAt === null && latitude === null && longitude === null && accuracyMeters === null && source === null) {
    return null;
  }
  return { capturedAt, latitude, longitude, accuracyMeters, source };
}

export function captureToResponse(capture: EvidenceCaptureMetadata | null | undefined): EvidenceCaptureResponse | null {
  if (!capture) return null;
  return {
    capturedAt: capture.capturedAt ? capture.capturedAt.toISOString() : null,
    latitude: capture.latitude,
    longitude: capture.longitude,
    accuracyMeters: capture.accuracyMeters,
    source: capture.source,
  };
}
