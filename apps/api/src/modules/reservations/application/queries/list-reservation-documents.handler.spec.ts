import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ListReservationDocumentsHandler } from './list-reservation-documents.handler';
import { ReservationDocumentRepositoryPort } from '../ports/reservation-document-repository.port';
import { ReservationDocumentStoragePort } from '../ports/reservation-document-storage.port';
import { ReservationRepositoryPort } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';

const QUERY = { firebaseUid: 'uid-1', companyId: 'company-1', branchId: 'branch-1', reservationId: 'res-1' };

function build(opts: { reservation?: object | null; forbidden?: boolean } = {}) {
  const documents = {
    list: jest.fn().mockResolvedValue([
      { id: 'd1', reservationId: 'res-1', documentType: 'PAYMENT_VOUCHER', objectUrl: 'https://storage.googleapis.com/b/v.jpg', createdAt: new Date() },
      { id: 'd2', reservationId: 'res-1', documentType: 'VIDEO_360', objectUrl: 'https://storage.googleapis.com/b/v.mp4', createdAt: new Date() },
    ]),
  } as unknown as jest.Mocked<ReservationDocumentRepositoryPort>;
  const reservations = {
    findById: jest.fn().mockResolvedValue(opts.reservation === undefined ? { id: 'res-1' } : opts.reservation),
  } as unknown as jest.Mocked<ReservationRepositoryPort>;
  const workContext = {
    authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'company-1', branchId: 'branch-1', roleId: 'role-1' }),
  } as unknown as jest.Mocked<WorkContextAuthorizationService>;
  const matrixAuth = {
    assertAllowed: opts.forbidden ? jest.fn().mockRejectedValue(new ForbiddenException()) : jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<MatrixAuthorizationService>;
  const storage = {
    signReadUrl: jest.fn(async (u: string) => `${u}?signed=1`),
  } as unknown as jest.Mocked<ReservationDocumentStoragePort>;
  return { handler: new ListReservationDocumentsHandler(documents, reservations, workContext, matrixAuth, storage), documents, matrixAuth, storage };
}

describe('ListReservationDocumentsHandler', () => {
  it('devuelve cada documento con enlace firmado de lectura', async () => {
    const { handler, matrixAuth, storage } = build();
    const result = await handler.execute(QUERY);
    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith('org-1', 'role-1', 'RESERVATION', 'READ_DETAIL', { companyId: 'company-1', branchId: 'branch-1' });
    expect(storage.signReadUrl).toHaveBeenCalledTimes(2);
    expect(result.map((d) => d.signedUrl)).toEqual([
      'https://storage.googleapis.com/b/v.jpg?signed=1',
      'https://storage.googleapis.com/b/v.mp4?signed=1',
    ]);
    expect(result[0].objectUrl).toBe('https://storage.googleapis.com/b/v.jpg');
  });

  it('rechaza sin permiso RESERVATION.READ_DETAIL y no firma nada', async () => {
    const { handler, documents, storage } = build({ forbidden: true });
    await expect(handler.execute(QUERY)).rejects.toBeInstanceOf(ForbiddenException);
    expect(documents.list).not.toHaveBeenCalled();
    expect(storage.signReadUrl).not.toHaveBeenCalled();
  });

  it('404 si la reserva no existe en el alcance', async () => {
    const { handler } = build({ reservation: null });
    await expect(handler.execute(QUERY)).rejects.toBeInstanceOf(NotFoundException);
  });
});
