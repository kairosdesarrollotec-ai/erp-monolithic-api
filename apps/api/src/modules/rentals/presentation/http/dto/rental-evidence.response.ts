import type { EvidenceCaptureResponse } from '../../../../../common/domain/evidence-capture';

export class RentalEvidenceResponse {
  id!: string;
  rentalId!: string;
  type!: 'PHOTO' | 'VIDEO';
  zone!: string;
  /** H-N1b (10-dic-2026): etiqueta en español de la zona de evidencia. */
  etiqueta!: string;
  objectUrl!: string;
  videoTag?: string | null;
  durationSeconds?: number | null;
  uploadedBy!: string;
  uploadedAt!: string;
  /** Metadatos de captura con cámara; null si no hay. */
  capture!: EvidenceCaptureResponse | null;
}
