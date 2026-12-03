import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import {
  RequestEvidenceUploadSessionHandler,
  MAX_EVIDENCE_PHOTO_BYTES,
  MAX_EVIDENCE_VIDEO_BYTES,
} from './request-evidence-upload-session.handler';
import { RequestEvidenceUploadSessionCommand } from './request-evidence-upload-session.command';
import { EvidenceVideoLimitReachedError, RentalStateConflictError } from '../../domain/rental-errors';
import { testRole } from '../../../users/testing/role-fixtures';

function buildStoragePort() {
  return {
    generateSignedUploadUrl: jest.fn().mockResolvedValue({
      uploadUrl: 'https://storage.googleapis.com/bucket/upload-signed-url',
      objectUrl: 'https://storage.googleapis.com/bucket/rental-evidence/.../uuid.jpg',
    }),
  };
}

function buildRentalsPort(status = 'PENDING_DELIVERY') {
  return {
    findById: jest.fn().mockResolvedValue({ id: 'rent-1', status, vehicleId: 'veh-1' }),
  };
}

function buildEvidenceRepo(videos = 0) {
  return { countByType: jest.fn().mockResolvedValue({ photos: 0, videos }) };
}

function buildWorkContext() {
  return {
    authorize: jest.fn().mockResolvedValue({
      organizationId: 'org-1',
      companyId: 'comp-1',
      branchId: 'branch-1',
      ...testRole('FRONT_OFFICE'),
    }),
  };
}

function buildMatrixAuth() {
  return { assertAllowed: jest.fn().mockResolvedValue(undefined) };
}

describe('RequestEvidenceUploadSessionHandler', () => {
  it('genera una sesión de carga y retorna uploadUrl y objectUrl', async () => {
    const storage = buildStoragePort();
    const rentals = buildRentalsPort();
    const workContext = buildWorkContext();
    const matrixAuth = buildMatrixAuth();
    const handler = new RequestEvidenceUploadSessionHandler(storage as any, rentals as any, workContext as any, matrixAuth as any, buildEvidenceRepo() as any);

    const result = await handler.execute(
      new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', 500_000),
    );

    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith('org-1', 'role-FRONT_OFFICE', 'RENTAL', 'UPLOAD_EVIDENCE', expect.anything());
    expect(storage.generateSignedUploadUrl).toHaveBeenCalledWith({
      companyId: 'comp-1',
      rentalId: 'rent-1',
      type: 'PHOTO',
      zone: 'FRONTAL',
      contentType: 'image/jpeg',
    });
    expect(result.objectUrl).toContain('storage.googleapis.com');
  });

  it('lanza PayloadTooLargeException si la foto supera 12 MB', async () => {
    const storage = buildStoragePort();
    const rentals = buildRentalsPort();
    const handler = new RequestEvidenceUploadSessionHandler(storage as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);

    await expect(
      handler.execute(
        new RequestEvidenceUploadSessionCommand(
          'rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', MAX_EVIDENCE_PHOTO_BYTES + 1,
        ),
      ),
    ).rejects.toThrow(PayloadTooLargeException);
    expect(storage.generateSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('lanza PayloadTooLargeException si el video supera el máximo permitido', async () => {
    const storage = buildStoragePort();
    const rentals = buildRentalsPort();
    const handler = new RequestEvidenceUploadSessionHandler(storage as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);

    await expect(
      handler.execute(
        new RequestEvidenceUploadSessionCommand(
          'rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'FRONTAL', 'video/mp4', MAX_EVIDENCE_VIDEO_BYTES + 1,
        ),
      ),
    ).rejects.toThrow(PayloadTooLargeException);
  });

  it('lanza NotFoundException si el alquiler no existe', async () => {
    const storage = buildStoragePort();
    const rentals = { findById: jest.fn().mockResolvedValue(null) };
    const handler = new RequestEvidenceUploadSessionHandler(storage as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);

    await expect(
      handler.execute(
        new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', 1000),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('lanza RentalStateConflictError si el alquiler no esta en PENDING_DELIVERY', async () => {
    const storage = buildStoragePort();
    const rentals = buildRentalsPort('ACTIVE');
    const handler = new RequestEvidenceUploadSessionHandler(storage as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);

    await expect(
      handler.execute(
        new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', 1000),
      ),
    ).rejects.toThrow(RentalStateConflictError);
  });

  describe('ENTREGA-02: zona ALCOHOL_TEST (Respuestas 2026-10-20 #10)', () => {
    const photoCmd = (zone: string) =>
      new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone as any, 'image/jpeg', 1000);

    it('la foto del alcolimetro se sube en VALIDATION', async () => {
      const storage = buildStoragePort();
      const handler = new RequestEvidenceUploadSessionHandler(storage as any, buildRentalsPort('VALIDATION') as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);
      await expect(handler.execute(photoCmd('ALCOHOL_TEST'))).resolves.toBeDefined();
      expect(storage.generateSignedUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ zone: 'ALCOHOL_TEST' }));
    });

    it('Punto 8 / T3: el video del alcolimetro se sube en VALIDATION y no lo bloquea el tope de 3 videos de entrega', async () => {
      const storage = buildStoragePort();
      const handler = new RequestEvidenceUploadSessionHandler(storage as any, buildRentalsPort('VALIDATION') as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo(3) as any);
      await expect(
        handler.execute(new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'ALCOHOL_TEST' as any, 'video/mp4', 5_000_000)),
      ).resolves.toBeDefined();
      expect(storage.generateSignedUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ zone: 'ALCOHOL_TEST', type: 'VIDEO' }));
    });

    it('T3: la zona MTC se sube en VALIDATION', async () => {
      const storage = buildStoragePort();
      const handler = new RequestEvidenceUploadSessionHandler(storage as any, buildRentalsPort('VALIDATION') as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);
      await expect(
        handler.execute(new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'MTC' as any, 'image/jpeg', 1_000_000)),
      ).resolves.toBeDefined();
      expect(storage.generateSignedUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ zone: 'MTC' }));
    });

    it('la foto del alcolimetro no se sube en PENDING_DELIVERY y una zona normal no se sube en VALIDATION', async () => {
      const h1 = new RequestEvidenceUploadSessionHandler(buildStoragePort() as any, buildRentalsPort('PENDING_DELIVERY') as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);
      await expect(h1.execute(photoCmd('ALCOHOL_TEST'))).rejects.toThrow(RentalStateConflictError);
      const h2 = new RequestEvidenceUploadSessionHandler(buildStoragePort() as any, buildRentalsPort('VALIDATION') as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo() as any);
      await expect(h2.execute(photoCmd('FRONTAL'))).rejects.toThrow(RentalStateConflictError);
    });
  });
  it('rechaza pedir sesión para un cuarto video (BR-INS-002/003)', async () => {
    const storage = buildStoragePort();
    const handler = new RequestEvidenceUploadSessionHandler(storage as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo(3) as any);

    await expect(
      handler.execute(new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'video/mp4', 1_000_000)),
    ).rejects.toThrow(EvidenceVideoLimitReachedError);
    expect(storage.generateSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('permite el tercer video y no limita las fotos aunque haya 3 videos', async () => {
    const storage = buildStoragePort();
    const withTwo = new RequestEvidenceUploadSessionHandler(storage as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo(2) as any);
    await expect(
      withTwo.execute(new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'video/mp4', 1_000_000)),
    ).resolves.toBeDefined();

    const withThree = new RequestEvidenceUploadSessionHandler(storage as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any, buildEvidenceRepo(3) as any);
    await expect(
      withThree.execute(new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', 500_000)),
    ).resolves.toBeDefined();
  });

  describe('T1 (1-dic-2026): zonas de paso 3 (BIOMETRIC_SHEET y RENIEC_RECORD)', () => {
    it('permite subir BIOMETRIC_SHEET y RENIEC_RECORD (PDF o imagen) en NOTARY_EVALUATION y CONTRACTING', async () => {
      for (const status of ['NOTARY_EVALUATION', 'CONTRACTING'] as const) {
        for (const zone of ['BIOMETRIC_SHEET', 'RENIEC_RECORD'] as const) {
          for (const contentType of ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const) {
            const storage = buildStoragePort();
            const handler = new RequestEvidenceUploadSessionHandler(
              storage as any,
              buildRentalsPort(status) as any,
              buildWorkContext() as any,
              buildMatrixAuth() as any,
              buildEvidenceRepo() as any,
            );
            await expect(
              handler.execute(
                new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone as any, contentType, 2_000_000),
              ),
            ).resolves.toBeDefined();
            expect(storage.generateSignedUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ zone, contentType }));
          }
        }
      }
    });

    it('rechaza BIOMETRIC_SHEET y RENIEC_RECORD en VALIDATION, PENDING_DELIVERY y ACTIVE (409 RentalStateConflictError)', async () => {
      for (const status of ['DRAFT', 'VALIDATION', 'PENDING_DELIVERY', 'ACTIVE'] as const) {
        for (const zone of ['BIOMETRIC_SHEET', 'RENIEC_RECORD'] as const) {
          const handler = new RequestEvidenceUploadSessionHandler(
            buildStoragePort() as any,
            buildRentalsPort(status) as any,
            buildWorkContext() as any,
            buildMatrixAuth() as any,
            buildEvidenceRepo() as any,
          );
          await expect(
            handler.execute(
              new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone as any, 'application/pdf', 1_000_000),
            ),
          ).rejects.toThrow(RentalStateConflictError);
        }
      }
    });

    it('bloquea VIDEO y video/* en BIOMETRIC_SHEET y RENIEC_RECORD (400 BadRequestException)', async () => {
      const handler = new RequestEvidenceUploadSessionHandler(
        buildStoragePort() as any,
        buildRentalsPort('NOTARY_EVALUATION') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
        buildEvidenceRepo() as any,
      );

      await expect(
        handler.execute(
          new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'BIOMETRIC_SHEET' as any, 'video/mp4', 1_000_000),
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        handler.execute(
          new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'RENIEC_RECORD' as any, 'video/webm', 1_000_000),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('aplica tope de 12 MB a BIOMETRIC_SHEET y RENIEC_RECORD (413 PayloadTooLargeException)', async () => {
      const handler = new RequestEvidenceUploadSessionHandler(
        buildStoragePort() as any,
        buildRentalsPort('NOTARY_EVALUATION') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
        buildEvidenceRepo() as any,
      );

      await expect(
        handler.execute(
          new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'BIOMETRIC_SHEET' as any, 'application/pdf', MAX_EVIDENCE_PHOTO_BYTES + 1),
        ),
      ).rejects.toThrow(PayloadTooLargeException);
    });
  });

  describe('A9 (Hallazgo 20): códigos específicos, mensajes en español y retryable en errores de subida', () => {
    it('devuelve EVIDENCE_FILE_TOO_LARGE (retryable=false) cuando supera el tamaño máximo', async () => {
      const handler = new RequestEvidenceUploadSessionHandler(
        buildStoragePort() as any,
        buildRentalsPort() as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
        buildEvidenceRepo() as any,
      );

      await expect(
        handler.execute(
          new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', MAX_EVIDENCE_PHOTO_BYTES + 10),
        ),
      ).rejects.toMatchObject({
        status: 413,
        response: {
          code: 'EVIDENCE_FILE_TOO_LARGE',
          retryable: false,
        },
      });
    });

    it('devuelve EVIDENCE_INVALID_CONTENT_TYPE cuando el MIME no corresponde al tipo PHOTO/VIDEO', async () => {
      const handler = new RequestEvidenceUploadSessionHandler(
        buildStoragePort() as any,
        buildRentalsPort() as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
        buildEvidenceRepo() as any,
      );

      await expect(
        handler.execute(
          new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'image/jpeg' as any, 1_000),
        ),
      ).rejects.toMatchObject({
        status: 400,
        response: {
          code: 'EVIDENCE_INVALID_CONTENT_TYPE',
          retryable: false,
        },
      });
    });

    it('devuelve 503 EVIDENCE_STORAGE_TRANSIENT_ERROR con retryable=true si GCS falla al firmar la sesión', async () => {
      const failingStorage = {
        generateSignedUploadUrl: jest.fn().mockRejectedValue(new Error('ECONNRESET GCS')),
      };
      const handler = new RequestEvidenceUploadSessionHandler(
        failingStorage as any,
        buildRentalsPort() as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
        buildEvidenceRepo() as any,
      );

      await expect(
        handler.execute(
          new RequestEvidenceUploadSessionCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', 1_000),
        ),
      ).rejects.toMatchObject({
        status: 503,
        response: {
          code: 'EVIDENCE_STORAGE_TRANSIENT_ERROR',
          retryable: true,
        },
      });
    });
  });
});
