import { getMaxChecklistPhotos, getMaxChecklistVideos } from './checklist-evidence';
import { getMinChecklistVideoSeconds } from './video-duration';

/**
 * Fuente única de reglas de subida de archivos del API (Bloque B · 15-dic-2026).
 *
 * IMPORTANTE: conserva exactamente los límites de peso, duración y conteos vigentes del API.
 * Solo agrega `image/png` en fotos de evidencia (RNC y zonas) donde ya es soportado por el backend.
 * Expuesto vía `GET /upload-rules` para que la web genere cada `UploadHint` sin contradicciones.
 */

export type UploadRuleCategory =
  | 'CUSTOMER_DOCUMENT'
  | 'PAYMENT_VOUCHER'
  | 'RENTAL_EVIDENCE_PHOTO'
  | 'RENTAL_EVIDENCE_VIDEO'
  | 'ALCOHOL_TEST_VIDEO'
  | 'MTC_DOCUMENT'
  | 'STEP3_ATTACHMENT'
  | 'RETURN_EVIDENCE_PHOTO'
  | 'RETURN_EVIDENCE_VIDEO'
  | 'RESERVATION_VIDEO_360'
  | 'RESERVATION_SIGNED_ACCEPTANCE'
  | 'RESERVATION_CONTRACT'
  | 'RESERVATION_POLICIES_SIGNED'
  | 'RESERVATION_VIDEO_SENT_CONFIRMATION'
  | 'VEHICLE_VIDEO_360'
  | 'VEHICLE_PHOTO'
  | 'EXPENSE_VOUCHER'
  | 'TEMPLATE_DOCUMENT'
  | 'CANDIDATE_CV'
  | 'HR_LEAVE_EVIDENCE'
  | 'HR_ATTENDANCE_PHOTO';

export interface UploadRuleDefinition {
  category: UploadRuleCategory;
  label: string;
  mimeTypes: readonly string[];
  formatLabels: readonly string[];
  accept: string;
  maxBytes: number;
  maxMb: number;
  minDurationSeconds: number | null;
  maxDurationSeconds: number | null;
  maxCount: number | null;
  hint: string;
}

const MB = 1024 * 1024;

export function formatDurationMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytesAsMb(bytes: number): string {
  const mb = bytes / MB;
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

export function joinSpanishList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} o ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} o ${items[items.length - 1]}`;
}

export function formatUploadHint(rule: {
  formatLabels: readonly string[];
  maxMb: number;
  minDurationSeconds?: number | null;
  maxDurationSeconds?: number | null;
}): string {
  const parts: string[] = [joinSpanishList(rule.formatLabels), `máx. ${rule.maxMb} MB`];
  if (rule.minDurationSeconds && rule.minDurationSeconds > 0) {
    const mins = rule.minDurationSeconds / 60;
    const durLabel = Number.isInteger(mins) ? `${mins} min` : formatDurationMmSs(rule.minDurationSeconds);
    parts.push(`mínimo ${durLabel}`);
  }
  if (rule.maxDurationSeconds && rule.maxDurationSeconds > 0) {
    const mins = rule.maxDurationSeconds / 60;
    const durLabel = Number.isInteger(mins) ? `${mins} min` : formatDurationMmSs(rule.maxDurationSeconds);
    parts.push(`máximo ${durLabel}`);
  }
  return `(${parts.join(' · ')})`;
}

export function formatFileTooLargeMessage(receivedBytes: number, maxBytes: number): string {
  const receivedLabel = formatBytesAsMb(receivedBytes);
  const maxLabel = formatBytesAsMb(maxBytes);
  return `Pesa ${receivedLabel}; el máximo es ${maxLabel}.`;
}

export function formatVideoTooShortMessage(durationSeconds: number, minSeconds: number): string {
  return `El video duró ${formatDurationMmSs(durationSeconds)}; el mínimo es ${formatDurationMmSs(minSeconds)} (${minSeconds} s).`;
}

interface StaticUploadRule {
  category: UploadRuleCategory;
  label: string;
  mimeTypes: readonly string[];
  formatLabels: readonly string[];
  accept: string;
  maxBytes: number;
  minDurationSeconds?: number | null;
  maxDurationSeconds?: number | null;
  maxCount?: number | null;
}

const STATIC_RULES: Record<UploadRuleCategory, StaticUploadRule> = {
  CUSTOMER_DOCUMENT: {
    category: 'CUSTOMER_DOCUMENT',
    label: 'Documento del cliente (consulta, reserva y alquiler)',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 20 * MB,
  },
  PAYMENT_VOUCHER: {
    category: 'PAYMENT_VOUCHER',
    label: 'Comprobante de pago (reserva, alquiler, garantía y cargos)',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 20 * MB,
  },
  RENTAL_EVIDENCE_PHOTO: {
    category: 'RENTAL_EVIDENCE_PHOTO',
    label: 'Foto de evidencia de entrega (zonas, RNC y alcoholímetro)',
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['JPG', 'PNG', 'WebP'],
    accept: 'image/jpeg,image/png,image/webp',
    maxBytes: 12 * MB,
  },
  RENTAL_EVIDENCE_VIDEO: {
    category: 'RENTAL_EVIDENCE_VIDEO',
    label: 'Video del checklist de entrega',
    mimeTypes: ['video/mp4', 'video/webm'],
    formatLabels: ['MP4', 'WebM'],
    accept: 'video/mp4,video/webm',
    maxBytes: 200 * MB,
  },
  ALCOHOL_TEST_VIDEO: {
    category: 'ALCOHOL_TEST_VIDEO',
    label: 'Video de prueba de alcoholemia',
    mimeTypes: ['video/mp4', 'video/webm'],
    formatLabels: ['MP4', 'WebM'],
    accept: 'video/mp4,video/webm',
    maxBytes: 200 * MB,
    minDurationSeconds: null,
  },
  MTC_DOCUMENT: {
    category: 'MTC_DOCUMENT',
    label: 'Captura o PDF de consulta MTC',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 12 * MB,
  },
  STEP3_ATTACHMENT: {
    category: 'STEP3_ATTACHMENT',
    label: 'Hoja de verificación biométrica / ficha RENIEC',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 12 * MB,
  },
  RETURN_EVIDENCE_PHOTO: {
    category: 'RETURN_EVIDENCE_PHOTO',
    label: 'Foto de evidencia de devolución (zonas, RNC y alcoholímetro)',
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['JPG', 'PNG', 'WebP'],
    accept: 'image/jpeg,image/png,image/webp',
    maxBytes: 12 * MB,
  },
  RETURN_EVIDENCE_VIDEO: {
    category: 'RETURN_EVIDENCE_VIDEO',
    label: 'Video del checklist de devolución',
    mimeTypes: ['video/mp4', 'video/webm'],
    formatLabels: ['MP4', 'WebM'],
    accept: 'video/mp4,video/webm',
    maxBytes: 200 * MB,
  },
  RESERVATION_VIDEO_360: {
    category: 'RESERVATION_VIDEO_360',
    label: 'Video 360° del vehículo (reserva remota)',
    mimeTypes: ['video/mp4', 'video/webm'],
    formatLabels: ['MP4', 'WebM'],
    accept: 'video/mp4,video/webm',
    maxBytes: 20 * MB,
  },
  RESERVATION_SIGNED_ACCEPTANCE: {
    category: 'RESERVATION_SIGNED_ACCEPTANCE',
    label: 'Documento de aceptación firmado (reserva remota)',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 20 * MB,
  },
  RESERVATION_CONTRACT: {
    category: 'RESERVATION_CONTRACT',
    label: 'Contrato de reserva firmado',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 20 * MB,
  },
  RESERVATION_POLICIES_SIGNED: {
    category: 'RESERVATION_POLICIES_SIGNED',
    label: 'Políticas de reserva leídas y firmadas',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 20 * MB,
  },
  RESERVATION_VIDEO_SENT_CONFIRMATION: {
    category: 'RESERVATION_VIDEO_SENT_CONFIRMATION',
    label: 'Captura de confirmación de que el cliente vio el video del vehículo',
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['JPG', 'PNG', 'WebP'],
    accept: 'image/jpeg,image/png,image/webp',
    maxBytes: 12 * MB,
  },
  VEHICLE_VIDEO_360: {
    category: 'VEHICLE_VIDEO_360',
    label: 'Video 360° del vehículo (Flota)',
    mimeTypes: ['video/mp4', 'video/webm'],
    formatLabels: ['MP4', 'WebM'],
    accept: 'video/mp4,video/webm',
    maxBytes: 100 * MB,
  },
  VEHICLE_PHOTO: {
    category: 'VEHICLE_PHOTO',
    label: 'Foto del vehículo (Flota)',
    mimeTypes: ['image/jpeg', 'image/webp'],
    formatLabels: ['JPG', 'WebP'],
    accept: 'image/jpeg,image/webp',
    maxBytes: 12 * MB,
  },
  EXPENSE_VOUCHER: {
    category: 'EXPENSE_VOUCHER',
    label: 'Comprobante de gasto',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
    formatLabels: ['PDF', 'JPG', 'PNG'],
    accept: 'application/pdf,image/jpeg,image/png',
    maxBytes: 12 * MB,
  },
  TEMPLATE_DOCUMENT: {
    category: 'TEMPLATE_DOCUMENT',
    label: 'Plantilla documental',
    mimeTypes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    formatLabels: ['PDF', 'DOCX'],
    accept: '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    maxBytes: 20 * MB,
  },
  CANDIDATE_CV: {
    category: 'CANDIDATE_CV',
    label: 'CV de postulante (Reclutamiento)',
    mimeTypes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg',
      'image/png',
    ],
    formatLabels: ['PDF', 'DOCX', 'JPG', 'PNG'],
    accept: '.pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png',
    maxBytes: 10 * MB,
  },
  HR_LEAVE_EVIDENCE: {
    category: 'HR_LEAVE_EVIDENCE',
    label: 'Sustento de permiso (Personal)',
    mimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['PDF', 'JPG', 'PNG', 'WebP'],
    accept: 'application/pdf,image/jpeg,image/png,image/webp',
    maxBytes: 10 * MB,
    maxCount: 5,
  },
  HR_ATTENDANCE_PHOTO: {
    category: 'HR_ATTENDANCE_PHOTO',
    label: 'Foto de evidencia de asistencia (Personal)',
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    formatLabels: ['JPG', 'PNG', 'WebP'],
    accept: 'image/jpeg,image/png,image/webp',
    maxBytes: 12 * MB,
  },
};

export const UPLOAD_RULES = STATIC_RULES;

function getReservationVideo360MinSeconds(): number | null {
  const raw = process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS;
  if (!raw || raw.trim() === '') return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function getUploadRulesCatalog(): Record<UploadRuleCategory, UploadRuleDefinition> {
  const minChecklistVideo = getMinChecklistVideoSeconds();
  const maxChecklistPhotos = getMaxChecklistPhotos();
  const maxChecklistVideos = getMaxChecklistVideos();
  const minResVideo360 = getReservationVideo360MinSeconds();

  const out = {} as Record<UploadRuleCategory, UploadRuleDefinition>;
  for (const key of Object.keys(STATIC_RULES) as UploadRuleCategory[]) {
    const base = STATIC_RULES[key];
    const maxMb = Math.round(base.maxBytes / MB);
    let minDurationSeconds: number | null = base.minDurationSeconds ?? null;
    const maxDurationSeconds: number | null = base.maxDurationSeconds ?? null;
    let maxCount: number | null = base.maxCount ?? null;

    if (key === 'RENTAL_EVIDENCE_PHOTO' || key === 'RETURN_EVIDENCE_PHOTO') {
      maxCount = maxChecklistPhotos;
    } else if (key === 'RENTAL_EVIDENCE_VIDEO' || key === 'RETURN_EVIDENCE_VIDEO') {
      minDurationSeconds = minChecklistVideo;
      maxCount = maxChecklistVideos;
    } else if (key === 'RESERVATION_VIDEO_360') {
      minDurationSeconds = minResVideo360;
    }

    out[key] = {
      category: base.category,
      label: base.label,
      mimeTypes: base.mimeTypes,
      formatLabels: base.formatLabels,
      accept: base.accept,
      maxBytes: base.maxBytes,
      maxMb,
      minDurationSeconds,
      maxDurationSeconds,
      maxCount,
      hint: formatUploadHint({
        formatLabels: base.formatLabels,
        maxMb,
        minDurationSeconds,
        maxDurationSeconds,
      }),
    };
  }
  return out;
}
