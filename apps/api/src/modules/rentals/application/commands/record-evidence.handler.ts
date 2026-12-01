import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
  EvidenceVideoLimitReachedError,
  EvidenceVideoTooShortError,
  MAX_EVIDENCE_VIDEOS,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import { getMinChecklistVideoSeconds } from '../../../../common/domain/video-duration';
import { RecordEvidenceCommand } from './record-evidence.command';
import { isTrustedObjectUrl } from '../../../../common/storage/local-dev-storage';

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
  constructor(
    private readonly evidence: RentalEvidenceRepositoryPort,
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
  ) {}

  async execute(command: RecordEvidenceCommand): Promise<RentalEvidenceRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'UPLOAD_EVIDENCE', { companyId: context.companyId, branchId: context.branchId });

    if (!isTrustedObjectUrl(command.objectUrl)) {
      throw new BadRequestException('objectUrl debe ser una URL de GCS valida (obtenida de upload-url).');
    }

    if (isStep3EvidenceZone(command.zone) && command.type === 'VIDEO') {
      throw new BadRequestException({
        code: 'INVALID_STEP3_EVIDENCE_TYPE',
        detail: `La zona ${command.zone} solo admite adjuntos de tipo PHOTO (PDF o imagen), no VIDEO.`,
      });
    }

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const rental = await this.rentals.findById(command.rentalId, scope);
    if (!rental) {
      throw new NotFoundException('Alquiler no encontrado.');
    }
    // Evidencias de paso 2 (ALCOHOL_TEST, MTC) en VALIDATION; paso 3 (BIOMETRIC_SHEET, RENIEC_RECORD) en NOTARY_EVALUATION/CONTRACTING; resto en PENDING_DELIVERY.
    const allowedStatuses = allowedEvidenceStatusesForZone(command.zone);
    if (!allowedStatuses.includes(rental.status)) {
      throw new RentalStateConflictError('registrar evidencia de entrega en', rental.status);
    }

    // O-67: idempotencia por objectUrl (lo emite el servidor en upload-url y es unico por subida). Un reintento del
    // cliente devuelve el registro existente en vez de duplicarlo; va ANTES del conteo para no chocar con el tope de videos.
    const existing = await this.evidence.findByObjectUrl(command.rentalId, command.objectUrl, scope);
    if (existing) {
      return existing;
    }

    // Punto 8 / T1: evidencias ajenas al checklist de entrega (paso 2 y paso 3) no consumen el tope de 3 videos.
    // Cierre Ola 2 (T3): los videos del checklist deben durar >= MIN_CHECKLIST_VIDEO_SECONDS (300 s); ALCOHOL_TEST queda exento.
    if (command.type === 'VIDEO' && !isNonChecklistEvidenceZone(command.zone)) {
      if (command.durationSeconds !== undefined) {
        const minSeconds = getMinChecklistVideoSeconds();
        if (command.durationSeconds < minSeconds) {
          throw new EvidenceVideoTooShortError(command.durationSeconds, minSeconds);
        }
      }
      const counts = await this.evidence.countByType(command.rentalId, scope);
      if (counts.videos >= MAX_EVIDENCE_VIDEOS) {
        throw new EvidenceVideoLimitReachedError();
      }
    }

    return this.evidence.record({
      rentalId: command.rentalId,
      scope,
      type: command.type,
      zone: command.zone,
      objectUrl: command.objectUrl,
      videoTag: command.videoTag,
      durationSeconds: command.durationSeconds,
      uploadedBy: command.firebaseUid,
    });
  }
}
