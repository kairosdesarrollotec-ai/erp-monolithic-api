import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ReturnEvidenceStoragePort } from '../ports/return-evidence-storage.port';
import { ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import {
  InvalidReturnEvidenceError,
  ReturnChecklistPhotoLimitExceededError,
  ReturnNotFoundError,
  ReturnStateConflictError,
  ReturnStorageUnavailableError,
  ReturnVideoLimitReachedError,
} from '../../domain/return-errors';
import {
  MAX_RETURN_EVIDENCE_BYTES,
  MAX_RETURN_PHOTO_BYTES,
  RETURN_EVIDENCE_ALLOWED_STATUSES,
} from '../../domain/return-evidence-requirements';
import {
  getMaxChecklistPhotos,
  getMaxChecklistVideos,
  isChecklistExcludedZone,
  normalizeEvidenceZone,
} from '../../../../common/domain/checklist-evidence';
import { formatFileTooLargeMessage } from '../../../../common/domain/upload-rules';
import { RequestReturnEvidenceUploadSessionCommand } from './request-return-evidence-upload-session.command';

/** TR-08 / BR-DEV-009 - URL firmada de GCS para subir foto/video del checklist de retorno. */
@Injectable()
export class RequestReturnEvidenceUploadSessionHandler {
  private readonly logger = new Logger(RequestReturnEvidenceUploadSessionHandler.name);

  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    private readonly storage: ReturnEvidenceStoragePort,
  ) {}

  async execute(
    command: RequestReturnEvidenceUploadSessionCommand,
  ): Promise<{ uploadUrl: string; objectUrl: string; expiresAt: Date }> {
    const { scope } = await this.access.authorize(command, 'UPLOAD_EVIDENCE');

    const expectedPrefix = command.type === 'PHOTO' ? 'image/' : 'video/';
    if (!command.contentType.startsWith(expectedPrefix)) {
      throw new InvalidReturnEvidenceError(
        `El tipo ${command.type} no admite contentType ${command.contentType} (se esperaba ${expectedPrefix}*).`,
        { reasonCode: 'EVIDENCE_INVALID_CONTENT_TYPE', retryable: false },
      );
    }
    const maxBytes = command.type === 'PHOTO' ? MAX_RETURN_PHOTO_BYTES : MAX_RETURN_EVIDENCE_BYTES;
    if (command.contentLength > maxBytes) {
      throw new InvalidReturnEvidenceError(
        formatFileTooLargeMessage(command.contentLength, maxBytes),
        { reasonCode: 'EVIDENCE_FILE_TOO_LARGE', maxBytes, receivedBytes: command.contentLength, retryable: false },
      );
    }

    const found = await this.returns.findById(command.returnId, scope);
    if (!found) {
      throw new ReturnNotFoundError(command.returnId);
    }
    if (!RETURN_EVIDENCE_ALLOWED_STATUSES.has(found.status)) {
      throw new ReturnStateConflictError('subir evidencia en', found.status);
    }

    const normalizedZone = normalizeEvidenceZone(command.zone);

    if (!isChecklistExcludedZone(normalizedZone)) {
      const counts = await this.returns.countEvidenceByType(command.returnId, scope);
      const maxPhotos = getMaxChecklistPhotos();
      const maxVideos = getMaxChecklistVideos();
      if (command.type === 'PHOTO' && counts.photos >= maxPhotos) {
        throw new ReturnChecklistPhotoLimitExceededError(maxPhotos, counts.photos);
      }
      if (command.type === 'VIDEO' && counts.videos >= maxVideos) {
        throw new ReturnVideoLimitReachedError(maxVideos);
      }
    }

    try {
      return await this.storage.generateSignedUploadUrl({
        companyId: command.companyId,
        returnId: command.returnId,
        type: command.type,
        zone: normalizedZone,
        contentType: command.contentType,
      });
    } catch (err) {
      if (err instanceof ReturnStorageUnavailableError) throw err;
      this.logger.error(
        JSON.stringify({
          event: 'return_evidence_upload_url_failed',
          returnId: command.returnId,
          zone: normalizedZone,
          type: command.type,
          errorMessage: err instanceof Error ? err.message : String(err),
        }),
      );
      throw new ServiceUnavailableException({
        code: 'EVIDENCE_STORAGE_TRANSIENT_ERROR',
        detail: 'No se pudo generar el enlace de subida en el almacenamiento. Intenta nuevamente en unos segundos.',
        retryable: true,
      });
    }
  }
}
