import { Injectable } from '@nestjs/common';
import { ReturnEvidenceRecord, ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import {
  InvalidReturnEvidenceError,
  ReturnEvidenceVideoTooShortError,
  ReturnNotFoundError,
  ReturnStateConflictError,
  ReturnVideoLimitReachedError,
} from '../../domain/return-errors';
import {
  MAX_RETURN_VIDEOS,
  RETURN_ALCOHOL_TEST_EVIDENCE_ZONE,
  RETURN_EVIDENCE_ALLOWED_STATUSES,
} from '../../domain/return-evidence-requirements';
import { getMinChecklistVideoSeconds } from '../../../../common/domain/video-duration';
import { RecordReturnEvidenceCommand } from './record-return-evidence.command';
import { isLocalDevStorageEnabled, localDevStorageBaseUrl } from '../../../../common/storage/local-dev-storage';

const GCS_URL_PREFIX = 'https://storage.googleapis.com/';

/** TR-08 / BR-DEV-009 - Confirma la evidencia ya subida a GCS con la URL firmada de upload-url. */
@Injectable()
export class RecordReturnEvidenceHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
  ) {}

  async execute(command: RecordReturnEvidenceCommand): Promise<ReturnEvidenceRecord> {
    const { context, scope } = await this.access.authorize(command, 'UPLOAD_EVIDENCE');

    // La URL debe ser un objeto de GCS emitido para ESTA devolución y empresa (aislamiento multiempresa).
    const ownedPath = `/companies/${command.companyId}/returns/${command.returnId}/`;
    const allowedPrefix = isLocalDevStorageEnabled() ? localDevStorageBaseUrl() : GCS_URL_PREFIX;
    if (!command.objectUrl.startsWith(allowedPrefix) || !command.objectUrl.includes(ownedPath)) {
      throw new InvalidReturnEvidenceError(
        'objectUrl debe ser una URL de GCS válida emitida por upload-url para esta devolución.',
      );
    }

    const found = await this.returns.findById(command.returnId, scope);
    if (!found) {
      throw new ReturnNotFoundError(command.returnId);
    }
    if (!RETURN_EVIDENCE_ALLOWED_STATUSES.has(found.status)) {
      throw new ReturnStateConflictError('registrar evidencia en', found.status);
    }

    // O-67: idempotencia por objectUrl (lo emite el servidor en upload-url y es unico por subida). Un reintento del
    // cliente devuelve el registro existente en vez de duplicarlo; va ANTES del conteo para no chocar con el tope de videos.
    const existing = await this.returns.findEvidenceByObjectUrl(command.returnId, command.objectUrl, scope);
    if (existing) {
      return existing;
    }

    if (command.type === 'VIDEO') {
      if (command.zone !== RETURN_ALCOHOL_TEST_EVIDENCE_ZONE && command.durationSeconds !== undefined) {
        const minSeconds = getMinChecklistVideoSeconds();
        if (command.durationSeconds < minSeconds) {
          throw new ReturnEvidenceVideoTooShortError(command.durationSeconds, minSeconds);
        }
      }
      const counts = await this.returns.countEvidenceByType(command.returnId, scope);
      if (counts.videos >= MAX_RETURN_VIDEOS) {
        throw new ReturnVideoLimitReachedError(MAX_RETURN_VIDEOS);
      }
    }

    return this.returns.addEvidence({
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      returnId: command.returnId,
      type: command.type,
      zone: command.zone,
      objectUrl: command.objectUrl,
      durationSeconds: command.durationSeconds,
      uploadedBy: command.firebaseUid,
    });
  }
}
