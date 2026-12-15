import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RentalEvidenceStoragePort } from '../ports/rental-evidence-storage.port';
import { RentalRepositoryPort } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  allowedEvidenceStatusesForZone,
  isNonChecklistEvidenceZone,
  isStep3EvidenceZone,
  STEP3_EVIDENCE_CONTENT_TYPES,
} from '../../domain/alcohol-test-result';
import {
  ChecklistPhotoLimitExceededError,
  DeliveryEvidenceNotAllowedInStage3Error,
  EvidenceVideoLimitReachedError,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import {
  getMaxChecklistPhotos,
  getMaxChecklistVideos,
} from '../../../../common/domain/checklist-evidence';
import { formatFileTooLargeMessage, UPLOAD_RULES } from '../../../../common/domain/upload-rules';
import { RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { RequestEvidenceUploadSessionCommand } from './request-evidence-upload-session.command';

// ALQ-09 / BR-INS-003 / BR-INS-004 - mismos limites de tamano que Fleet
// (SDD-00 §16.5) para fotos; el limite de video es un supuesto propio de
// esta tarea (no hay un BR que fije un tamano maximo de video) - ajustar
// si BA/Arquitectura define uno distinto.
export const MAX_EVIDENCE_PHOTO_BYTES = UPLOAD_RULES.RENTAL_EVIDENCE_PHOTO.maxBytes;
export const MAX_EVIDENCE_VIDEO_BYTES = UPLOAD_RULES.RENTAL_EVIDENCE_VIDEO.maxBytes;

@Injectable()
export class RequestEvidenceUploadSessionHandler {
  private readonly logger = new Logger(RequestEvidenceUploadSessionHandler.name);

  constructor(
    private readonly storage: RentalEvidenceStoragePort,
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly evidence: RentalEvidenceRepositoryPort,
  ) {}

  async execute(
    command: RequestEvidenceUploadSessionCommand,
  ): Promise<{ uploadUrl: string; objectUrl: string }> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'UPLOAD_EVIDENCE', { companyId: context.companyId, branchId: context.branchId });

    const isStep3 = isStep3EvidenceZone(command.zone);
    if (isStep3) {
      if (
        command.type === 'VIDEO' ||
        !(STEP3_EVIDENCE_CONTENT_TYPES as readonly string[]).includes(command.contentType)
      ) {
        throw new BadRequestException({
          code: 'INVALID_STEP3_EVIDENCE_TYPE',
          detail: `La zona ${command.zone} solo admite PDF o imagen (${STEP3_EVIDENCE_CONTENT_TYPES.join(', ')}), no video.`,
        });
      }
    }

    if (!isStep3) {
      if (command.type === 'VIDEO' && !command.contentType.startsWith('video/')) {
        throw new BadRequestException({
          code: 'EVIDENCE_INVALID_CONTENT_TYPE',
          detail: `Un video debe enviarse con tipo MIME video/* (recibido: ${command.contentType}).`,
          retryable: false,
        });
      }
      if (command.type === 'PHOTO' && command.contentType.startsWith('video/')) {
        throw new BadRequestException({
          code: 'EVIDENCE_INVALID_CONTENT_TYPE',
          detail: `Una foto o documento no puede enviarse con tipo MIME de video (${command.contentType}).`,
          retryable: false,
        });
      }
    }

    const maxBytes = command.type === 'VIDEO' ? MAX_EVIDENCE_VIDEO_BYTES : MAX_EVIDENCE_PHOTO_BYTES;
    if (command.contentLength > maxBytes) {
      throw new PayloadTooLargeException({
        code: 'EVIDENCE_FILE_TOO_LARGE',
        detail: formatFileTooLargeMessage(command.contentLength, maxBytes),
        maxBytes,
        receivedBytes: command.contentLength,
        retryable: false,
      });
    }

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const rental = await this.rentals.findById(command.rentalId, scope);
    if (!rental) {
      throw new NotFoundException({
        code: 'RENTAL_NOT_FOUND',
        detail: 'Alquiler no encontrado.',
        retryable: false,
      });
    }
    // Evidencias de paso 2 (ALCOHOL_TEST, MTC) en VALIDATION; paso 3 (BIOMETRIC_SHEET, RENIEC_RECORD) en NOTARY_EVALUATION/CONTRACTING; resto en PENDING_DELIVERY.
    const allowedStatuses = allowedEvidenceStatusesForZone(command.zone);
    if (!allowedStatuses.includes(rental.status)) {
      if (
        !isStep3 &&
        command.zone !== 'ALCOHOL_TEST' &&
        command.zone !== 'MTC' &&
        (rental.status === 'NOTARY_EVALUATION' || rental.status === 'CONTRACTING')
      ) {
        throw new DeliveryEvidenceNotAllowedInStage3Error();
      }
      throw new RentalStateConflictError('subir evidencia de entrega en', rental.status);
    }

    // API-1 / A1 (BR-INS-002/003): tope de 35 fotos y 3 videos del checklist en servidor.
    // Las zonas excluidas (ALCOHOL_TEST, MTC, BIOMETRIC_SHEET, RENIEC_RECORD, FUEL_LEVEL, ODOMETER) no cuentan.
    if (!isNonChecklistEvidenceZone(command.zone)) {
      const counts = await this.evidence.countByType(command.rentalId, scope);
      const maxPhotos = getMaxChecklistPhotos();
      const maxVideos = getMaxChecklistVideos();
      if (command.type === 'PHOTO' && counts.photos >= maxPhotos) {
        throw new ChecklistPhotoLimitExceededError(maxPhotos, counts.photos);
      }
      if (command.type === 'VIDEO' && counts.videos >= maxVideos) {
        throw new EvidenceVideoLimitReachedError(maxVideos);
      }
    }

    try {
      return await this.storage.generateSignedUploadUrl({
        companyId: command.companyId,
        rentalId: command.rentalId,
        type: command.type,
        zone: command.zone,
        contentType: command.contentType,
      });
    } catch (err) {
      if (err instanceof ServiceUnavailableException) {
        const res = err.getResponse();
        throw new ServiceUnavailableException(
          typeof res === 'object' && res !== null
            ? { ...(res as Record<string, unknown>), code: 'EVIDENCE_STORAGE_TRANSIENT_ERROR', retryable: true }
            : { code: 'EVIDENCE_STORAGE_TRANSIENT_ERROR', detail: String(res), retryable: true },
        );
      }
      this.logger.error(
        JSON.stringify({
          event: 'rental_evidence_upload_url_failed',
          rentalId: command.rentalId,
          zone: command.zone,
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
