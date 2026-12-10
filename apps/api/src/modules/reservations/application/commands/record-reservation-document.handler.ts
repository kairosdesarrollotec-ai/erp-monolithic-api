import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ReservationDocumentRecord, ReservationDocumentRepositoryPort } from '../ports/reservation-document-repository.port';
import { ReservationDocumentType } from '../ports/reservation-document-storage.port';
import { ReservationRepositoryPort } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { isTrustedObjectUrl } from '../../../../common/storage/local-dev-storage';

/**
 * Punto 9 (10-dic-2026): parámetro opcional `RESERVA_VIDEO_360_MIN_SEGUNDOS` (default 0 = sin restricción).
 * Permite activar una duración mínima para el video 360° en reservas remotas sin cambios de código.
 */
export function getMinReservationVideo360Seconds(): number {
  const raw = process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS;
  if (!raw || raw.trim() === '') return 0;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

export interface RecordReservationDocumentCommand {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  reservationId: string;
  documentType: ReservationDocumentType;
  objectUrl: string;
  durationSeconds?: number;
}

@Injectable()
export class RecordReservationDocumentHandler {
  constructor(
    private readonly documents: ReservationDocumentRepositoryPort,
    private readonly reservations: ReservationRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
  ) {}

  async execute(command: RecordReservationDocumentCommand): Promise<ReservationDocumentRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    if (!isTrustedObjectUrl(command.objectUrl)) {
      throw new BadRequestException('objectUrl debe ser una URL de GCS válida (obtenida de upload-url).');
    }

    if (command.documentType === 'VIDEO_360') {
      const minSeconds = getMinReservationVideo360Seconds();
      if (minSeconds > 0 && command.durationSeconds !== undefined && command.durationSeconds < minSeconds) {
        throw new UnprocessableEntityException({
          code: 'VIDEO_360_TOO_SHORT',
          detail: `El video 360° debe durar al menos ${minSeconds} segundos (recibido: ${command.durationSeconds} s).`,
          minSeconds,
          durationSeconds: command.durationSeconds,
          retryable: false,
        });
      }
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

    return this.documents.record({
      reservationId: command.reservationId,
      organizationId: context.organizationId,
      documentType: command.documentType,
      objectUrl: command.objectUrl,
    });
  }
}
