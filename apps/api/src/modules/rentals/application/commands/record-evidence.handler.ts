import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS,
  isTransientDatabaseError,
  runWithTransientDbRetry,
} from '../../../../common/persistence/prisma-transient-retry';
import { RentalEvidenceRecord, RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { RentalRepositoryPort } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  allowedEvidenceStatusesForZone,
  isNonChecklistEvidenceZone,
  isStep3EvidenceZone,
} from '../../domain/alcohol-test-result';
import {
  ChecklistPhotoLimitExceededError,
  DeliveryEvidenceNotAllowedInStage3Error,
  EvidenceVideoLimitReachedError,
  EvidenceVideoTooShortError,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import { getMinChecklistVideoSeconds } from '../../../../common/domain/video-duration';
import {
  getMaxChecklistPhotos,
  getMaxChecklistVideos,
} from '../../../../common/domain/checklist-evidence';
import { RecordEvidenceCommand } from './record-evidence.command';
import { isTrustedObjectUrl } from '../../../../common/storage/local-dev-storage';
import { EvidenceCaptureInvalidError, normalizeEvidenceCapture } from '../../../../common/domain/evidence-capture';

/**
 * ALQ-09 / BR-INS-003 / BR-INS-004 - registra en BD la evidencia que el
 * cliente ya subio directamente a GCS con la URL firmada obtenida de
 * RequestEvidenceUploadSessionHandler (mismo patron de 2 pasos que Fleet:
 * pedir sesion firmada -> subir a GCS -> confirmar). Aqui la confirmacion
 * si persiste un registro (a diferencia de Fleet, donde el objectUrl se
 * guarda directo en el vehiculo) porque complete-delivery necesita contar
 * evidencias reales (BR-INS-003/004).
 */
@Injectable()
export class RecordEvidenceHandler {
  private readonly logger = new Logger(RecordEvidenceHandler.name);
  private readonly retryDelaysMs: readonly number[];

  constructor(
    private readonly evidence: RentalEvidenceRepositoryPort,
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    @Optional() retryDelaysMs?: readonly number[],
  ) {
    this.retryDelaysMs = retryDelaysMs ?? DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS;
  }

  async execute(command: RecordEvidenceCommand): Promise<RentalEvidenceRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'UPLOAD_EVIDENCE', { companyId: context.companyId, branchId: context.branchId });

    if (!isTrustedObjectUrl(command.objectUrl)) {
      throw new BadRequestException({
        code: 'INVALID_EVIDENCE_OBJECT_URL',
        detail: 'objectUrl debe ser una URL de GCS válida (obtenida de upload-url).',
        retryable: false,
      });
    }

    if (isStep3EvidenceZone(command.zone) && command.type === 'VIDEO') {
      throw new BadRequestException({
        code: 'INVALID_STEP3_EVIDENCE_TYPE',
        detail: `La zona ${command.zone} solo admite adjuntos de tipo PHOTO (PDF o imagen), no VIDEO.`,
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
        !isStep3EvidenceZone(command.zone) &&
        command.zone !== 'ALCOHOL_TEST' &&
        command.zone !== 'MTC' &&
        (rental.status === 'NOTARY_EVALUATION' || rental.status === 'CONTRACTING')
      ) {
        throw new DeliveryEvidenceNotAllowedInStage3Error();
      }
      throw new RentalStateConflictError('registrar evidencia de entrega en', rental.status);
    }

    // Cierre Ola 2 (T3): los videos del checklist deben durar >= MIN_CHECKLIST_VIDEO_SECONDS (300 s); zonas excluidas quedan exentas.
    const isChecklistZone = !isNonChecklistEvidenceZone(command.zone);
    if (command.type === 'VIDEO' && isChecklistZone && command.durationSeconds !== undefined) {
      const minSeconds = getMinChecklistVideoSeconds();
      if (command.durationSeconds < minSeconds) {
        throw new EvidenceVideoTooShortError(command.durationSeconds, minSeconds);
      }
    }

    let capture;
    try {
      capture = normalizeEvidenceCapture(command.capture, new Date());
    } catch (err) {
      if (err instanceof EvidenceCaptureInvalidError) {
        throw new BadRequestException({ code: 'INVALID_EVIDENCE_CAPTURE', detail: err.detail, retryable: false });
      }
      throw err;
    }

    const maxPhotos = getMaxChecklistPhotos();
    const maxVideos = getMaxChecklistVideos();
    const recordInput = {
      rentalId: command.rentalId,
      scope,
      type: command.type,
      zone: command.zone,
      objectUrl: command.objectUrl,
      videoTag: command.videoTag,
      durationSeconds: command.durationSeconds,
      uploadedBy: command.firebaseUid,
      capture,
    };

    // API-1 / A1 + A9: conteo bloqueante + idempotencia con reintento acotado ante contención transitoria de BD.
    if (typeof this.evidence.recordWithinChecklistLimits === 'function') {
      try {
        return await runWithTransientDbRetry(
          () =>
            this.evidence.recordWithinChecklistLimits!(recordInput, {
              maxPhotos,
              maxVideos,
              enforceLimits: isChecklistZone,
            }),
          {
            retryDelaysMs: this.retryDelaysMs,
            onRetry: (attempt, totalAttempts, err) => {
              this.logger.warn(
                JSON.stringify({
                  event: 'rental_evidence_record_retry',
                  rentalId: command.rentalId,
                  zone: command.zone,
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
              event: 'rental_evidence_record_failed_transient',
              rentalId: command.rentalId,
              zone: command.zone,
              type: command.type,
              errorMessage: err instanceof Error ? err.message : String(err),
            }),
          );
          throw new ServiceUnavailableException({
            code: 'EVIDENCE_RECORD_TRANSIENT_ERROR',
            detail:
              'No se pudo registrar la evidencia por una contención temporal del servidor. Puedes reintentar sin volver a subir el archivo.',
            retryable: true,
          });
        }
        throw err;
      }
    }

    // Fallback para puertos en memoria / mocks de pruebas unitarias.
    const existing = await this.evidence.findByObjectUrl(command.rentalId, command.objectUrl, scope);
    if (existing) {
      return existing;
    }

    if (isChecklistZone) {
      const counts = await this.evidence.countByType(command.rentalId, scope);
      if (command.type === 'PHOTO' && counts.photos >= maxPhotos) {
        throw new ChecklistPhotoLimitExceededError(maxPhotos, counts.photos);
      }
      if (command.type === 'VIDEO' && counts.videos >= maxVideos) {
        throw new EvidenceVideoLimitReachedError(maxVideos);
      }
    }

    return this.evidence.record(recordInput);
  }
}
