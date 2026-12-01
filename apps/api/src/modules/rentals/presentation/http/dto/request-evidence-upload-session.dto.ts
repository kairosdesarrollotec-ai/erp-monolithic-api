import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export const RENTAL_EVIDENCE_ZONES = [
  'FRONTAL',
  'LATERAL_IZQUIERDO',
  'LATERAL_DERECHO',
  'POSTERIOR',
  'INTERIOR',
  // ENTREGA-02 (Respuestas 2026-10-20 #10): foto de la prueba de alcoholimetro, sin hora; se sube en VALIDATION.
  'ALCOHOL_TEST',
  // T3 (27-nov-2026): adjunto de consulta al MTC (captura o PDF) en VALIDATION.
  'MTC',
  // T1 (1-dic-2026): hoja del biométrico entregada por notaría (PDF o imagen) en NOTARY_EVALUATION/CONTRACTING.
  'BIOMETRIC_SHEET',
  // T1 (1-dic-2026): constancia de verificación RENIEC sin notaría (PDF o imagen) en NOTARY_EVALUATION/CONTRACTING.
  'RENIEC_RECORD',
  // T7 (27-nov-2026): fotos obligatorias en registro de combustible (RNC).
  'FUEL_LEVEL',
  'ODOMETER',
] as const;

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

export const RENTAL_EVIDENCE_CONTENT_TYPES = [
  'image/jpeg',
  'image/webp',
  'image/png',
  'application/pdf',
  'video/mp4',
  'video/webm',
] as const;

export class RequestEvidenceUploadSessionDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(['PHOTO', 'VIDEO'], { message: 'type must be PHOTO or VIDEO' })
  type!: 'PHOTO' | 'VIDEO';

  @IsIn(RENTAL_EVIDENCE_ZONES, {
    message: `zone must be one of: ${RENTAL_EVIDENCE_ZONES.join(', ')}`,
  })
  zone!: (typeof RENTAL_EVIDENCE_ZONES)[number];

  @IsIn(RENTAL_EVIDENCE_CONTENT_TYPES, {
    message: `contentType must be one of: ${RENTAL_EVIDENCE_CONTENT_TYPES.join(', ')}`,
  })
  contentType!: (typeof RENTAL_EVIDENCE_CONTENT_TYPES)[number];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_BYTES)
  contentLength!: number;

  @IsOptional()
  @IsString()
  videoTag?: string;
}
