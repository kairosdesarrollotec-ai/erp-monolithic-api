import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RecordEvidenceHandler } from './record-evidence.handler';
import { RecordEvidenceCommand } from './record-evidence.command';
import {
  ChecklistPhotoLimitExceededError,
  EvidenceVideoLimitReachedError,
  EvidenceVideoTooShortError,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import { testRole } from '../../../users/testing/role-fixtures';

function buildEvidencePort() {
  return {
    record: jest.fn().mockResolvedValue({
      id: 'ev-1',
      rentalId: 'rent-1',
      type: 'PHOTO',
      zone: 'FRONTAL',
      objectUrl: 'https://storage.googleapis.com/bucket/rental-evidence/x.jpg',
      uploadedBy: 'uid-1',
      uploadedAt: new Date(),
    }),
    countByType: jest.fn().mockResolvedValue({ photos: 0, videos: 0 }),
    findByObjectUrl: jest.fn().mockResolvedValue(null),
    list: jest.fn(),
  };
}

function buildRentalsPort(status = 'PENDING_DELIVERY') {
  return { findById: jest.fn().mockResolvedValue({ id: 'rent-1', status }) };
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

describe('RecordEvidenceHandler', () => {
  it('registra la evidencia cuando objectUrl es de GCS y el alquiler esta PENDING_DELIVERY', async () => {
    const evidence = buildEvidencePort();
    const rentals = buildRentalsPort();
    const handler = new RecordEvidenceHandler(evidence as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any);

    const result = await handler.execute(
      new RecordEvidenceCommand(
        'rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL',
        'https://storage.googleapis.com/bucket/rental-evidence/rent-1/photo/frontal/uuid.jpg',
      ),
    );

    expect(evidence.record).toHaveBeenCalledWith({
      rentalId: 'rent-1',
      scope: { organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'branch-1' },
      type: 'PHOTO',
      zone: 'FRONTAL',
      objectUrl: 'https://storage.googleapis.com/bucket/rental-evidence/rent-1/photo/frontal/uuid.jpg',
      uploadedBy: 'uid-1',
      capture: null,
    });
    expect(result.id).toBe('ev-1');
  });

  it('guarda los metadatos de captura de la cámara (fecha, ubicación, origen)', async () => {
    const evidence = buildEvidencePort();
    const rentals = buildRentalsPort();
    const handler = new RecordEvidenceHandler(evidence as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any);
    const capturedAt = new Date(Date.now() - 60_000);

    await handler.execute(
      new RecordEvidenceCommand(
        'rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL',
        'https://storage.googleapis.com/bucket/rental-evidence/rent-1/photo/frontal/uuid.jpg',
        undefined, undefined,
        { capturedAt, latitude: -13.16, longitude: -74.22, accuracyMeters: 12, source: 'CAMERA' },
      ),
    );

    expect(evidence.record).toHaveBeenCalledWith(
      expect.objectContaining({
        capture: { capturedAt, latitude: -13.16, longitude: -74.22, accuracyMeters: 12, source: 'CAMERA' },
      }),
    );
  });

  it('rechaza ubicación incompleta o fecha de captura futura', async () => {
    const evidence = buildEvidencePort();
    const rentals = buildRentalsPort();
    const handler = new RecordEvidenceHandler(evidence as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any);
    const url = 'https://storage.googleapis.com/bucket/rental-evidence/rent-1/photo/frontal/uuid.jpg';

    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', url, undefined, undefined, { latitude: -13.1 }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', url, undefined, undefined, {
          capturedAt: new Date(Date.now() + 3_600_000),
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(evidence.record).not.toHaveBeenCalled();
  });

  it('rechaza con BadRequestException si objectUrl no es de GCS', async () => {
    const evidence = buildEvidencePort();
    const rentals = buildRentalsPort();
    const handler = new RecordEvidenceHandler(evidence as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any);

    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'https://evil.example.com/x.jpg'),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(evidence.record).not.toHaveBeenCalled();
  });

  it('lanza NotFoundException si el alquiler no existe', async () => {
    const evidence = buildEvidencePort();
    const rentals = { findById: jest.fn().mockResolvedValue(null) };
    const handler = new RecordEvidenceHandler(evidence as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any);

    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'https://storage.googleapis.com/bucket/x.jpg'),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('lanza RentalStateConflictError si el alquiler no esta en PENDING_DELIVERY', async () => {
    const evidence = buildEvidencePort();
    const rentals = buildRentalsPort('ACTIVE');
    const handler = new RecordEvidenceHandler(evidence as any, rentals as any, buildWorkContext() as any, buildMatrixAuth() as any);

    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'https://storage.googleapis.com/bucket/x.jpg'),
      ),
    ).rejects.toThrow(RentalStateConflictError);
  });

  it('ENTREGA-02: la foto ALCOHOL_TEST se registra en VALIDATION y no en PENDING_DELIVERY', async () => {
    const mk = (status: string) => ({
      evidence: { record: jest.fn().mockResolvedValue({ id: 'ev-1' }), findByObjectUrl: jest.fn().mockResolvedValue(null) },
      handler: undefined as any,
      status,
    });
    const ok = mk('VALIDATION');
    ok.handler = new RecordEvidenceHandler(ok.evidence as any, buildRentalsPort('VALIDATION') as any, buildWorkContext() as any, buildMatrixAuth() as any);
    const cmd = new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'ALCOHOL_TEST' as any, 'https://storage.googleapis.com/bucket/a.jpg');
    await expect(ok.handler.execute(cmd)).resolves.toBeDefined();
    expect(ok.evidence.record).toHaveBeenCalledWith(expect.objectContaining({ zone: 'ALCOHOL_TEST' }));

    const bad = mk('PENDING_DELIVERY');
    bad.handler = new RecordEvidenceHandler(bad.evidence as any, buildRentalsPort('PENDING_DELIVERY') as any, buildWorkContext() as any, buildMatrixAuth() as any);
    await expect(bad.handler.execute(cmd)).rejects.toThrow(RentalStateConflictError);
  });
  it('rechaza registrar un cuarto video y no persiste (BR-INS-002/003)', async () => {
    const evidence = buildEvidencePort();
    evidence.countByType.mockResolvedValue({ photos: 35, videos: 3 });
    const handler = new RecordEvidenceHandler(evidence as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any);

    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'https://storage.googleapis.com/bucket/rental-evidence/rent-1/video/interior/uuid.mp4'),
      ),
    ).rejects.toThrow(EvidenceVideoLimitReachedError);
    expect(evidence.record).not.toHaveBeenCalled();
  });

  it('registra el tercer video (había 2)', async () => {
    const evidence = buildEvidencePort();
    evidence.countByType.mockResolvedValue({ photos: 35, videos: 2 });
    const handler = new RecordEvidenceHandler(evidence as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any);

    await handler.execute(
      new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'https://storage.googleapis.com/bucket/rental-evidence/rent-1/video/interior/uuid.mp4'),
    );
    expect(evidence.record).toHaveBeenCalledTimes(1);
  });

  it('O-67: si el objectUrl ya esta registrado devuelve el registro existente sin duplicar', async () => {
    const evidence = buildEvidencePort();
    const existing = { id: 'ev-0', rentalId: 'rent-1', type: 'PHOTO', zone: 'FRONTAL', objectUrl: 'https://storage.googleapis.com/bucket/x.jpg', uploadedBy: 'uid-1', uploadedAt: new Date() };
    evidence.findByObjectUrl.mockResolvedValue(existing);
    const handler = new RecordEvidenceHandler(evidence as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any);

    const result = await handler.execute(
      new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'https://storage.googleapis.com/bucket/x.jpg'),
    );

    expect(result).toBe(existing);
    expect(evidence.findByObjectUrl).toHaveBeenCalledWith(
      'rent-1',
      'https://storage.googleapis.com/bucket/x.jpg',
      { organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'branch-1' },
    );
    expect(evidence.record).not.toHaveBeenCalled();
  });

  it('O-67: el reintento de un video ya registrado no falla por el tope de 3 videos', async () => {
    const evidence = buildEvidencePort();
    const existing = { id: 'ev-v', rentalId: 'rent-1', type: 'VIDEO', zone: 'INTERIOR', objectUrl: 'https://storage.googleapis.com/bucket/v.mp4', uploadedBy: 'uid-1', uploadedAt: new Date() };
    evidence.findByObjectUrl.mockResolvedValue(existing);
    evidence.countByType.mockResolvedValue({ photos: 35, videos: 3 });
    const handler = new RecordEvidenceHandler(evidence as any, buildRentalsPort() as any, buildWorkContext() as any, buildMatrixAuth() as any);

    await expect(
      handler.execute(
        new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'https://storage.googleapis.com/bucket/v.mp4'),
      ),
    ).resolves.toBe(existing);
    expect(evidence.countByType).not.toHaveBeenCalled();
    expect(evidence.record).not.toHaveBeenCalled();
  });

  it('permite registrar video con rotulo opcional videoTag (T10)', async () => {
    const evidence = buildEvidencePort();
    const handler = new RecordEvidenceHandler(
      evidence as any,
      buildRentalsPort() as any,
      buildWorkContext() as any,
      buildMatrixAuth() as any,
    );

    await handler.execute(
      new RecordEvidenceCommand(
        'rent-1',
        'uid-1',
        'comp-1',
        'branch-1',
        'VIDEO',
        'INTERIOR',
        'https://storage.googleapis.com/bucket/video.mp4',
        'VUELTA_MANZANA',
      ),
    );

    expect(evidence.record).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'VIDEO',
        zone: 'INTERIOR',
        videoTag: 'VUELTA_MANZANA',
      }),
    );
  });

  describe('T1 (1-dic-2026): registro de zonas de paso 3 (BIOMETRIC_SHEET y RENIEC_RECORD)', () => {
    it('registra BIOMETRIC_SHEET y RENIEC_RECORD en NOTARY_EVALUATION y CONTRACTING', async () => {
      for (const status of ['NOTARY_EVALUATION', 'CONTRACTING'] as const) {
        for (const zone of ['BIOMETRIC_SHEET', 'RENIEC_RECORD'] as const) {
          const evidence = buildEvidencePort();
          const handler = new RecordEvidenceHandler(
            evidence as any,
            buildRentalsPort(status) as any,
            buildWorkContext() as any,
            buildMatrixAuth() as any,
          );
          await expect(
            handler.execute(
              new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone as any, 'https://storage.googleapis.com/bucket/doc.pdf'),
            ),
          ).resolves.toBeDefined();
          expect(evidence.record).toHaveBeenCalledWith(expect.objectContaining({ zone, type: 'PHOTO' }));
        }
      }
    });

    it('rechaza registrar BIOMETRIC_SHEET y RENIEC_RECORD fuera de NOTARY_EVALUATION/CONTRACTING', async () => {
      for (const status of ['VALIDATION', 'PENDING_DELIVERY', 'ACTIVE'] as const) {
        for (const zone of ['BIOMETRIC_SHEET', 'RENIEC_RECORD'] as const) {
          const evidence = buildEvidencePort();
          const handler = new RecordEvidenceHandler(
            evidence as any,
            buildRentalsPort(status) as any,
            buildWorkContext() as any,
            buildMatrixAuth() as any,
          );
          await expect(
            handler.execute(
              new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone as any, 'https://storage.googleapis.com/bucket/doc.pdf'),
            ),
          ).rejects.toThrow(RentalStateConflictError);
          expect(evidence.record).not.toHaveBeenCalled();
        }
      }
    });

    it('rechaza registrar VIDEO en BIOMETRIC_SHEET o RENIEC_RECORD (400 BadRequestException)', async () => {
      const evidence = buildEvidencePort();
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('NOTARY_EVALUATION') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );
      await expect(
        handler.execute(
          new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'BIOMETRIC_SHEET' as any, 'https://storage.googleapis.com/bucket/v.mp4'),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(evidence.record).not.toHaveBeenCalled();
    });
  });

  describe('T3 (1-dic-2026): duración mínima de videos del checklist (>= 300 s)', () => {
    it('rechaza con 422 EVIDENCE_VIDEO_TOO_SHORT un video del checklist con durationSeconds < 300', async () => {
      const evidence = buildEvidencePort();
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('PENDING_DELIVERY') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );

      await expect(
        handler.execute(
          new RecordEvidenceCommand(
            'rent-1',
            'uid-1',
            'comp-1',
            'branch-1',
            'VIDEO',
            'INTERIOR',
            'https://storage.googleapis.com/bucket/short.mp4',
            'INTERNO',
            299,
          ),
        ),
      ).rejects.toThrow(EvidenceVideoTooShortError);
      expect(evidence.record).not.toHaveBeenCalled();
    });

    it('acepta un video del checklist con durationSeconds >= 300 y persiste la duración', async () => {
      const evidence = buildEvidencePort();
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('PENDING_DELIVERY') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );

      await handler.execute(
        new RecordEvidenceCommand(
          'rent-1',
          'uid-1',
          'comp-1',
          'branch-1',
          'VIDEO',
          'INTERIOR',
          'https://storage.googleapis.com/bucket/ok.mp4',
          'INTERNO',
          300,
        ),
      );
      expect(evidence.record).toHaveBeenCalledWith(expect.objectContaining({ durationSeconds: 300 }));
    });

    it('exime el video del alcoholímetro (zone=ALCOHOL_TEST) incluso con 30 s', async () => {
      const evidence = buildEvidencePort();
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('VALIDATION') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );

      await expect(
        handler.execute(
          new RecordEvidenceCommand(
            'rent-1',
            'uid-1',
            'comp-1',
            'branch-1',
            'VIDEO',
            'ALCOHOL_TEST',
            'https://storage.googleapis.com/bucket/alc.mp4',
            undefined,
            30,
          ),
        ),
      ).resolves.toBeDefined();
      expect(evidence.record).toHaveBeenCalledWith(expect.objectContaining({ zone: 'ALCOHOL_TEST', durationSeconds: 30 }));
    });

    it('permite omitir durationSeconds por compatibilidad hacia atrás', async () => {
      const evidence = buildEvidencePort();
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('PENDING_DELIVERY') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );

      await expect(
        handler.execute(
          new RecordEvidenceCommand(
            'rent-1',
            'uid-1',
            'comp-1',
            'branch-1',
            'VIDEO',
            'INTERIOR',
            'https://storage.googleapis.com/bucket/legacy.mp4',
          ),
        ),
      ).resolves.toBeDefined();
      expect(evidence.record).toHaveBeenCalledTimes(1);
    });
  });

  describe('API-1 / A1 (2-dic-2026): topes de 35 fotos y 3 videos con zonas excluidas', () => {
    it('rechaza la 36.ª foto de checklist con 422 CHECKLIST_PHOTO_LIMIT_EXCEEDED', async () => {
      const evidence = buildEvidencePort();
      evidence.countByType.mockResolvedValue({ photos: 35, videos: 0 });
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('PENDING_DELIVERY') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );

      const err = await handler
        .execute(
          new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'https://storage.googleapis.com/bucket/p36.jpg'),
        )
        .catch((e: unknown) => e as any);
      expect(err).toMatchObject({
        httpStatus: 422,
        code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED',
        extra: expect.objectContaining({ currentCount: 35, max: 35 }),
      });
      expect(err.detail).toContain('35 fotos registradas');
      expect(err.detail).toContain('máximo permitido: 35');
      expect(err.detail).toContain('BIOMETRIC_SHEET');
      expect(err.detail).toContain('no cuentan');
      expect(evidence.record).not.toHaveBeenCalled();
    });

    it('acepta fotos FUEL_LEVEL y ODOMETER incluso cuando el checklist ya está en 35 fotos', async () => {
      for (const zone of ['FUEL_LEVEL', 'ODOMETER'] as const) {
        const evidence = buildEvidencePort();
        evidence.countByType.mockResolvedValue({ photos: 35, videos: 3 });
        const handler = new RecordEvidenceHandler(
          evidence as any,
          buildRentalsPort('PENDING_DELIVERY') as any,
          buildWorkContext() as any,
          buildMatrixAuth() as any,
        );

        await expect(
          handler.execute(
            new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone, `https://storage.googleapis.com/bucket/${zone}.jpg`),
          ),
        ).resolves.toBeDefined();
        expect(evidence.record).toHaveBeenCalledWith(expect.objectContaining({ zone }));
      }
    });

    it('rechaza el 4.º video de checklist con 422 CHECKLIST_VIDEO_LIMIT_EXCEEDED', async () => {
      const evidence = buildEvidencePort();
      evidence.countByType.mockResolvedValue({ photos: 35, videos: 3 });
      const handler = new RecordEvidenceHandler(
        evidence as any,
        buildRentalsPort('PENDING_DELIVERY') as any,
        buildWorkContext() as any,
        buildMatrixAuth() as any,
      );

      await expect(
        handler.execute(
          new RecordEvidenceCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'INTERIOR', 'https://storage.googleapis.com/bucket/v4.mp4'),
        ),
      ).rejects.toMatchObject({ code: 'CHECKLIST_VIDEO_LIMIT_EXCEEDED' });
      expect(ChecklistPhotoLimitExceededError).toBeDefined();
    });
  });
});
