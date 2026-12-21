import type { Prisma } from '@prisma/client';
import { RentalScope } from './rental-repository.port';
import type { EvidenceCaptureMetadata } from '../../../../common/domain/evidence-capture';

export type RentalEvidenceKind = 'PHOTO' | 'VIDEO';

export interface RentalEvidenceRecord {
  id: string;
  rentalId: string;
  type: RentalEvidenceKind;
  zone: string;
  objectUrl: string;
  videoTag?: string | null;
  durationSeconds?: number | null;
  uploadedBy: string;
  uploadedAt: Date;
  /** Metadatos de captura con cámara (null si no hay). */
  capture?: EvidenceCaptureMetadata | null;
}

export interface RecordRentalEvidenceInput {
  rentalId: string;
  scope: RentalScope;
  type: RentalEvidenceKind;
  zone: string;
  objectUrl: string;
  videoTag?: string | null;
  durationSeconds?: number | null;
  uploadedBy: string;
  capture?: EvidenceCaptureMetadata | null;
}

export interface RentalEvidenceCounts {
  photos: number;
  videos: number;
}

/**
 * ALQ-09 / BR-INS-003 / BR-INS-004 - persistencia de evidencia real (foto/
 * video) del checklist de entrega. Ver nota en el modelo Prisma
 * `RentalEvidence`: no existe aun una tabla transversal `evidence`, por lo
 * que esto es especifico de Rentals.
 */
export interface ChecklistLimitCheckOptions {
  maxPhotos: number;
  maxVideos: number;
  enforceLimits: boolean;
}

export abstract class RentalEvidenceRepositoryPort {
  abstract record(
    input: RecordRentalEvidenceInput,
    tx?: Prisma.TransactionClient,
  ): Promise<RentalEvidenceRecord>;

  /**
   * API-1 / A1: registra una evidencia bajo bloqueo transaccional por alquiler
   * (`SELECT ... FOR UPDATE`), garantizando idempotencia por objectUrl y topes
   * de fotos/videos del checklist ante subidas paralelas.
   */
  recordWithinChecklistLimits?(
    input: RecordRentalEvidenceInput,
    limits: ChecklistLimitCheckOptions,
  ): Promise<RentalEvidenceRecord>;

  abstract countByType(
    rentalId: string,
    scope: RentalScope,
    tx?: Prisma.TransactionClient,
  ): Promise<RentalEvidenceCounts>;

  /** O-67: busca una evidencia ya registrada con ese objectUrl en el alquiler (idempotencia ante reintentos del cliente). */
  abstract findByObjectUrl(
    rentalId: string,
    objectUrl: string,
    scope: RentalScope,
    tx?: Prisma.TransactionClient,
  ): Promise<RentalEvidenceRecord | null>;

  abstract list(rentalId: string, scope: RentalScope): Promise<RentalEvidenceRecord[]>;

  /** Elimina una evidencia del alquiler dentro del scope; devuelve false si no existia. */
  abstract delete(rentalId: string, evidenceId: string, scope: RentalScope, tx?: Prisma.TransactionClient): Promise<boolean>;
}
