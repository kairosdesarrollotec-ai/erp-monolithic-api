import { Injectable, NotFoundException, PayloadTooLargeException, UnprocessableEntityException } from '@nestjs/common';
import { checkReservationDocumentContent } from '../../domain/reservation-document-content';
import { ReservationDocumentStoragePort, ReservationDocumentContentType, ReservationDocumentType } from '../ports/reservation-document-storage.port';
import { ReservationRepositoryPort } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { formatFileTooLargeMessage, UPLOAD_RULES } from '../../../../common/domain/upload-rules';

const MAX_DOCUMENT_BYTES = UPLOAD_RULES.CUSTOMER_DOCUMENT.maxBytes;

export interface RequestReservationDocumentUploadSessionCommand {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  reservationId: string;
  documentType: ReservationDocumentType;
  contentType: ReservationDocumentContentType;
  contentLength: number;
}

@Injectable()
export class RequestReservationDocumentUploadSessionHandler {
  constructor(
    private readonly storage: ReservationDocumentStoragePort,
    private readonly reservations: ReservationRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
  ) {}

  async execute(
    command: RequestReservationDocumentUploadSessionCommand,
  ): Promise<{ uploadUrl: string; objectUrl: string }> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    if (command.contentLength > MAX_DOCUMENT_BYTES) {
      throw new PayloadTooLargeException(formatFileTooLargeMessage(command.contentLength, MAX_DOCUMENT_BYTES));
    }

    const contentCheck = checkReservationDocumentContent(command.documentType, command.contentType);
    if (!contentCheck.ok) {
      throw new UnprocessableEntityException({
        code: 'DOCUMENT_CONTENT_TYPE_MISMATCH',
        detail:
          contentCheck.expected === 'video'
            ? 'El video 360° del vehículo debe ser un archivo de video (MP4 o WebM).'
            : 'Este documento debe ser una imagen o un PDF, no un video.',
      });
    }

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const reservation = await this.reservations.findById(command.reservationId, scope);
    if (!reservation) {
      throw new NotFoundException('Reserva no encontrada.');
    }

    return this.storage.generateSignedUploadUrl({
      companyId: command.companyId,
      reservationId: command.reservationId,
      documentType: command.documentType,
      contentType: command.contentType,
    });
  }
}
