import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import {
  DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS,
  isTransientDatabaseError,
  runWithTransientDbRetry,
} from '../../../../common/persistence/prisma-transient-retry';
import { ReturnEvidenceRecord, ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import {
  InvalidReturnEvidenceError,
  ReturnChecklistPhotoLimitExceededError,
  ReturnEvidenceVideoTooShortError,
  ReturnNotFoundError,
  ReturnStateConflictError,
  ReturnVideoLimitReachedError,
} from '../../domain/return-errors';
import {
  RETURN_ALCOHOL_TEST_EVIDENCE_ZONE,
  RETURN_EVIDENCE_ALLOWED_STATUSES,
} from '../../domain/return-evidence-requirements';
import { getMinChecklistVideoSeconds } from '../../../../common/domain/video-duration';
import { EvidenceCaptureInvalidError, normalizeEvidenceCapture } from '../../../../common/domain/evidence-capture';
import {
  getMaxChecklistPhotos,
  getMaxChecklistVideos,
  isChecklistExcludedZone,
  normalizeEvidenceZone,
} from '../../../../common/domain/checklist-evidence';
import { RecordReturnEvidenceCommand } from './record-return-evidence.command';
import { isLocalDevStorageEnabled, localDevStorageBaseUrl } from '../../../../common/storage/local-dev-storage';

const GCS_URL_PREFIX = 'https://storage.googleapis.com/';

/** TR-08 / BR-DEV-009 - Confirma la evidencia ya subida a GCS con la URL firmada de upload-url. */
@Injectable()
export class RecordReturnEvidenceHandler {
  private readonly logger = new Logger(RecordReturnEvidenceHandler.name);
  private readonly retryDelaysMs: readonly number[];

  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    @Optional() retryDelaysMs?: readonly number[],
  ) {
    this.retryDelaysMs = retryDelaysMs ?? DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS;
  }

  async execute(command: RecordReturnEvidenceCommand): Promise<ReturnEvidenceRecord> {
    const { context, scope } = await this.access.authorize(command, 'UPLOAD_EVIDENCE');

    // La URL debe ser un objeto de GCS emitido para ESTA devolución y empresa (aislamiento multiempresa).
    const ownedPath = `/companies/${command.companyId}/returns/${command.returnId}/`;
    const allowedPrefix = isLocalDevStorageEnabled() ? localDevStorageBaseUrl() : GCS_URL_PREFIX;
    if (!command.objectUrl.startsWith(allowedPrefix) || !command.objectUrl.includes(ownedPath)) {
      throw new InvalidReturnEvidenceError(
        'objectUrl debe ser una URL de GCS válida emitida por upload-url para esta devolución.',
        { reasonCode: 'INVALID_EVIDENCE_OBJECT_URL', retryable: false },
      );
    }

    const found = await this.returns.findById(command.returnId, scope);
    if (!found) {
      throw new ReturnNotFoundError(command.returnId);
    }
    if (!RETURN_EVIDENCE_ALLOWED_STATUSES.has(found.status)) {
      throw new ReturnStateConflictError('registrar evidencia en', found.status);
    }

    const normalizedZone = normalizeEvidenceZone(command.zone);
    const isChecklistZone = !isChecklistExcludedZone(normalizedZone);
    if (
      command.type === 'VIDEO' &&
      normalizedZone !== RETURN_ALCOHOL_TEST_EVIDENCE_ZONE &&
      isChecklistZone &&
      command.durationSeconds !== undefined
    ) {
      const minSeconds = getMinChecklistVideoSeconds();
      if (command.durationSeconds < minSeconds) {
        throw new ReturnEvidenceVideoTooShortError(command.durationSeconds, minSeconds);
      }
    }

    let capture;
    try {
      capture = normalizeEvidenceCapture(command.capture, new Date());
    } catch (err) {
      if (err instanceof EvidenceCaptureInvalidError) {
        throw new InvalidReturnEvidenceError(err.detail);
      }
      throw err;
    }

    const maxPhotos = getMaxChecklistPhotos();
    const maxVideos = getMaxChecklistVideos();
    const input = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      returnId: command.returnId,
      type: command.type,
      zone: normalizedZone,
      objectUrl: command.objectUrl,
      durationSeconds: command.durationSeconds,
      uploadedBy: command.firebaseUid,
      capture,
    };

    // API-1 / A1 + A9: inserción atómica con bloqueo FOR UPDATE y reintento acotado ante contención transitoria de BD.
    if (typeof this.returns.addEvidenceWithinChecklistLimits === 'function') {
      try {
        return await runWithTransientDbRetry(
          () =>
            this.returns.addEvidenceWithinChecklistLimits!(input, scope, {
              maxPhotos,
              maxVideos,
              enforceLimits: isChecklistZone,
            }),
          {
            retryDelaysMs: this.retryDelaysMs,
            onRetry: (attempt, totalAttempts, err) => {
              this.logger.warn(
                JSON.stringify({
                  event: 'return_evidence_record_retry',
                  returnId: command.returnId,
                  zone: normalizedZone,
                  type: command.type,
                  attempt,
                  totalAttempts,
                  errorMessage: err instanceof Error ? err.message : String(err),
                }),
              );
            },
          },
        );
      } catch (err) {
        if (isTransientDatabaseError(err)) {
          this.logger.error(
            JSON.stringify({
              event: 'return_evidence_record_failed_transient',
              returnId: command.returnId,
              zone: normalizedZone,
              type: command.type,
              errorMessage: err instanceof Error ? err.message : String(err),
            }),
          );
          throw new ServiceUnavailableException({
            code: 'EVIDENCE_RECORD_TRANSIENT_ERROR',
            detail:
              'No se pudo registrar la evidencia de devolución por una contención temporal del servidor. Puedes reintentar sin volver a subir el archivo.',
            retryable: true,
          });
        }
        throw err;
      }
    }

    // Fallback para mocks de pruebas unitarias.
    const existing = await this.returns.findEvidenceByObjectUrl(command.returnId, command.objectUrl, scope);
    if (existing) {
      return existing;
    }

    if (isChecklistZone) {
      const counts = await this.returns.countEvidenceByType(command.returnId, scope);
      if (command.type === 'PHOTO' && counts.photos >= maxPhotos) {
        throw new ReturnChecklistPhotoLimitExceededError(maxPhotos, counts.photos);
      }
      if (command.type === 'VIDEO' && counts.videos >= maxVideos) {
        throw new ReturnVideoLimitReachedError(maxVideos);
      }
    }

    return this.returns.addEvidence(input);
  }
}
