import { Injectable, NotFoundException } from '@nestjs/common';
import { ReservationDocumentRecord, ReservationDocumentRepositoryPort } from '../ports/reservation-document-repository.port';
import { ReservationDocumentStoragePort } from '../ports/reservation-document-storage.port';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { ReservationRepositoryPort } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';

/** Documento de la reserva con enlace firmado temporal de lectura (`signedUrl`). */
export interface ReservationDocumentWithSignedUrl extends ReservationDocumentRecord {
  signedUrl: string;
}

export interface ListReservationDocumentsQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  reservationId: string;
}

@Injectable()
export class ListReservationDocumentsHandler {
  constructor(
    private readonly documents: ReservationDocumentRepositoryPort,
    private readonly reservations: ReservationRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly storage: ReservationDocumentStoragePort,
  ) {}

  async execute(query: ListReservationDocumentsQuery): Promise<ReservationDocumentWithSignedUrl[]> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RESERVATION', 'READ_DETAIL', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: query.companyId,
      branchId: query.branchId,
    };

    const reservation = await this.reservations.findById(query.reservationId, scope);
    if (!reservation) {
      throw new NotFoundException('Reserva no encontrada.');
    }

    const rows = await this.documents.list(query.reservationId, context.organizationId);
    return Promise.all(rows.map(async (row) => ({ ...row, signedUrl: await this.storage.signReadUrl(row.objectUrl) })));
  }
}
