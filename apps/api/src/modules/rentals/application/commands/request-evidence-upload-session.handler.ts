import { Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { RentalEvidenceStoragePort } from '../ports/rental-evidence-storage.port';
import { RentalRepositoryPort } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { isStep2EvidenceZone } from '../../domain/alcohol-test-result';
import { EvidenceVideoLimitReachedError, MAX_EVIDENCE_VIDEOS, RentalStateConflictError } from '../../domain/rental-errors';
import { RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { RequestEvidenceUploadSessionCommand } from './request-evidence-upload-session.command';

// ALQ-09 / BR-INS-003 / BR-INS-004 - mismos limites de tamano que Fleet
// (SDD-00 §16.5) para fotos; el limite de video es un supuesto propio de
// esta tarea (no hay un BR que fije un tamano maximo de video) - ajustar
// si BA/Arquitectura define uno distinto.
export const MAX_EVIDENCE_PHOTO_BYTES = 12 * 1024 * 1024;
export const MAX_EVIDENCE_VIDEO_BYTES = 200 * 1024 * 1024;

@Injectable()
export class RequestEvidenceUploadSessionHandler {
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

    const maxBytes = command.type === 'VIDEO' ? MAX_EVIDENCE_VIDEO_BYTES : MAX_EVIDENCE_PHOTO_BYTES;
    if (command.contentLength > maxBytes) {
      throw new PayloadTooLargeException(
        `El archivo supera el tamaño máximo permitido de ${Math.round(maxBytes / (1024 * 1024))} MB (recibido: ${command.contentLength} bytes).`,
      );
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
    // Evidencias de paso 2 (ALCOHOL_TEST y MTC) se suben en VALIDATION; el resto, en PENDING_DELIVERY.
    const isStep2 = isStep2EvidenceZone(command.zone);
    const allowedStatus = isStep2 ? 'VALIDATION' : 'PENDING_DELIVERY';
    if (rental.status !== allowedStatus) {
      throw new RentalStateConflictError('subir evidencia de entrega en', rental.status);
    }

    // BR-INS-002/003: tope de 3 videos por checklist, validado en servidor (no solo en la UI).
    // Punto 8: los videos de paso 2 (alcoholímetro) no consumen el tope de carrocería/interior.
    if (command.type === 'VIDEO' && !isStep2) {
      const counts = await this.evidence.countByType(command.rentalId, scope);
      if (counts.videos >= MAX_EVIDENCE_VIDEOS) {
        throw new EvidenceVideoLimitReachedError();
      }
    }

    return this.storage.generateSignedUploadUrl({
      companyId: command.companyId,
      rentalId: command.rentalId,
      type: command.type,
      zone: command.zone,
      contentType: command.contentType,
    });
  }
}
