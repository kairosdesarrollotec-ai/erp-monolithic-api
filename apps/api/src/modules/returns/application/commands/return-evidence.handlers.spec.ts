import { ForbiddenException } from '@nestjs/common';
import { RequestReturnEvidenceUploadSessionHandler } from './request-return-evidence-upload-session.handler';
import { RequestReturnEvidenceUploadSessionCommand } from './request-return-evidence-upload-session.command';
import { RecordReturnEvidenceHandler } from './record-return-evidence.handler';
import { RecordReturnEvidenceCommand } from './record-return-evidence.command';
import { ReturnEvidenceStoragePort } from '../ports/return-evidence-storage.port';
import {
  InvalidReturnEvidenceError,
  ReturnEvidenceVideoTooShortError,
  ReturnNotFoundError,
  ReturnStateConflictError,
  ReturnVideoLimitReachedError,
} from '../../domain/return-errors';
import { buildDeps, buildReturnRecord } from '../../testing/return-test-fixtures';

describe('Evidencia de devolución (TR-08 / BR-DEV-009)', () => {
  const expiresAt = new Date('2026-10-05T12:15:00.000Z');

  function buildUpload(role: 'CAMPO' | 'FINANZAS' = 'CAMPO', status: Parameters<typeof buildReturnRecord>[0] = { status: 'INSPECCION' }) {
    const deps = buildDeps({ role });
    deps.returns.findById.mockResolvedValue(buildReturnRecord(status));
    const storage: jest.Mocked<ReturnEvidenceStoragePort> = {
      generateSignedUploadUrl: jest.fn().mockResolvedValue({
        uploadUrl: 'https://signed.example/upload',
        objectUrl: 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/photo_capot_1.jpg',
        expiresAt,
      }),
    };
    return { deps, storage, handler: new RequestReturnEvidenceUploadSessionHandler(deps.access, deps.returns, storage) };
  }

  const upload = (type: 'PHOTO' | 'VIDEO', contentType: 'image/jpeg' | 'video/mp4', length: number) =>
    new RequestReturnEvidenceUploadSessionCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', type, 'capot', contentType, length);

  describe('request upload session', () => {
    it('devuelve la URL firmada con su expiración', async () => {
      const { storage, handler } = buildUpload();
      const session = await handler.execute(upload('PHOTO', 'image/jpeg', 1_000_000));
      expect(session.expiresAt).toBe(expiresAt);
      expect(storage.generateSignedUploadUrl).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: 'comp-1', returnId: 'ret-1', type: 'PHOTO', zone: 'capot', contentType: 'image/jpeg' }),
      );
    });

    it('PHOTO con contentType de video, o foto mayor a 12 MB -> InvalidReturnEvidenceError', async () => {
      const { storage, handler } = buildUpload();
      await expect(handler.execute(upload('PHOTO', 'video/mp4', 1000))).rejects.toThrow(InvalidReturnEvidenceError);
      await expect(handler.execute(upload('PHOTO', 'image/jpeg', 13 * 1024 * 1024))).rejects.toThrow(InvalidReturnEvidenceError);
      expect(storage.generateSignedUploadUrl).not.toHaveBeenCalled();
    });

    it('VIDEO hasta 50 MB permitido; VIDEO con imagen rechazado', async () => {
      const { handler } = buildUpload();
      await expect(handler.execute(upload('VIDEO', 'video/mp4', 50 * 1024 * 1024))).resolves.toBeDefined();
      await expect(handler.execute(upload('VIDEO', 'image/jpeg', 1000))).rejects.toThrow(InvalidReturnEvidenceError);
    });

    it('un cuarto VIDEO -> ReturnVideoLimitReachedError; con 2 videos permite el tercero; fotos respetan su propio tope de 35', async () => {
      const full = buildUpload();
      full.deps.returns.countEvidenceByType.mockResolvedValue({ photos: 34, videos: 3 });
      await expect(full.handler.execute(upload('VIDEO', 'video/mp4', 1000))).rejects.toThrow(ReturnVideoLimitReachedError);
      expect(full.storage.generateSignedUploadUrl).not.toHaveBeenCalled();
      await expect(full.handler.execute(upload('PHOTO', 'image/jpeg', 1000))).resolves.toBeDefined();

      full.deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 0 });
      await expect(full.handler.execute(upload('PHOTO', 'image/jpeg', 1000))).rejects.toMatchObject({
        code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED',
      });

      const two = buildUpload();
      two.deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 2 });
      await expect(two.handler.execute(upload('VIDEO', 'video/mp4', 1000))).resolves.toBeDefined();
    });

    it('estado que no admite evidencia (PROGRAMADA/CERRADA) -> ReturnStateConflictError', async () => {
      for (const status of ['PROGRAMADA', 'CERRADA'] as const) {
        const { handler } = buildUpload('CAMPO', { status });
        await expect(handler.execute(upload('PHOTO', 'image/jpeg', 1000))).rejects.toThrow(ReturnStateConflictError);
      }
    });

    it('devolución inexistente -> ReturnNotFoundError; rol FINANZAS no puede subir evidencia', async () => {
      const missing = buildUpload();
      missing.deps.returns.findById.mockResolvedValue(null);
      await expect(missing.handler.execute(upload('PHOTO', 'image/jpeg', 1000))).rejects.toThrow(ReturnNotFoundError);

      const forbidden = buildUpload('FINANZAS');
      await expect(forbidden.handler.execute(upload('PHOTO', 'image/jpeg', 1000))).rejects.toThrow(ForbiddenException);
    });
  });

  describe('record evidence', () => {
    const goodUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/photo_capot_1.jpg';
    const record = (objectUrl: string) =>
      new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'capot', objectUrl);

    function buildRecord(status: Parameters<typeof buildReturnRecord>[0] = { status: 'INSPECCION' }) {
      const deps = buildDeps({ role: 'CAMPO' });
      deps.returns.findById.mockResolvedValue(buildReturnRecord(status));
      deps.returns.addEvidence.mockImplementation(async (input) => ({ id: 'ev-1', ...input, uploadedAt: new Date('2026-10-05T12:00:00Z') }));
      return { deps, handler: new RecordReturnEvidenceHandler(deps.access, deps.returns) };
    }

    it('registra la evidencia con organización del contexto y el uploader', async () => {
      const { deps, handler } = buildRecord();
      const saved = await handler.execute(record(goodUrl));
      expect(saved.id).toBe('ev-1');
      expect(deps.returns.addEvidence).toHaveBeenCalledWith({
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-1',
        type: 'PHOTO',
        zone: 'capot',
        objectUrl: goodUrl,
        uploadedBy: 'uid-1',
        capture: null,
      });
    });

    it('rechaza registrar un cuarto video y no persiste', async () => {
      const { deps, handler } = buildRecord();
      deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 3 });
      const videoUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/video_interior_1.mp4';
      await expect(
        handler.execute(new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'interior', videoUrl)),
      ).rejects.toThrow(ReturnVideoLimitReachedError);
      expect(deps.returns.addEvidence).not.toHaveBeenCalled();
    });

    it('O-67: si el objectUrl ya esta registrado devuelve el registro existente sin duplicar', async () => {
      const { deps, handler } = buildRecord();
      const existing = {
        id: 'ev-0',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-1',
        type: 'PHOTO' as const,
        zone: 'capot',
        objectUrl: goodUrl,
        uploadedBy: 'uid-1',
        uploadedAt: new Date('2026-10-05T11:00:00Z'),
      };
      deps.returns.findEvidenceByObjectUrl.mockResolvedValue(existing);
      const saved = await handler.execute(record(goodUrl));
      expect(saved).toBe(existing);
      expect(deps.returns.findEvidenceByObjectUrl).toHaveBeenCalledWith('ret-1', goodUrl, expect.objectContaining({ organizationId: 'org-1' }));
      expect(deps.returns.addEvidence).not.toHaveBeenCalled();
    });

    it('O-67: el reintento de un video ya registrado no falla por el tope de 3 videos', async () => {
      const { deps, handler } = buildRecord();
      const videoUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/video_interior_1.mp4';
      const existing = {
        id: 'ev-v',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-1',
        type: 'VIDEO' as const,
        zone: 'interior',
        objectUrl: videoUrl,
        uploadedBy: 'uid-1',
        uploadedAt: new Date('2026-10-05T11:00:00Z'),
      };
      deps.returns.findEvidenceByObjectUrl.mockResolvedValue(existing);
      deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 3 });
      const saved = await handler.execute(
        new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'interior', videoUrl),
      );
      expect(saved).toBe(existing);
      expect(deps.returns.countEvidenceByType).not.toHaveBeenCalled();
      expect(deps.returns.addEvidence).not.toHaveBeenCalled();
    });

    it('rechaza URLs que no son de GCS o que pertenecen a otra devolución/empresa', async () => {
      const { deps, handler } = buildRecord();
      await expect(handler.execute(record('https://evil.example/x.jpg'))).rejects.toThrow(InvalidReturnEvidenceError);
      await expect(
        handler.execute(record('https://storage.googleapis.com/bucket/companies/comp-1/returns/OTRA/photo.jpg')),
      ).rejects.toThrow(InvalidReturnEvidenceError);
      await expect(
        handler.execute(record('https://storage.googleapis.com/bucket/companies/comp-2/returns/ret-1/photo.jpg')),
      ).rejects.toThrow(InvalidReturnEvidenceError);
      expect(deps.returns.addEvidence).not.toHaveBeenCalled();
    });

    it('estado SIN_DANOS no admite más evidencia', async () => {
      const { handler } = buildRecord({ status: 'SIN_DANOS' });
      await expect(handler.execute(record(goodUrl))).rejects.toThrow(ReturnStateConflictError);
    });

    it('T3: rechaza con 422 EVIDENCE_VIDEO_TOO_SHORT un video de checklist con durationSeconds < 300', async () => {
      const { deps, handler } = buildRecord();
      const videoUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/video_short.mp4';
      await expect(
        handler.execute(
          new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'interior', videoUrl, 120),
        ),
      ).rejects.toThrow(ReturnEvidenceVideoTooShortError);
      expect(deps.returns.addEvidence).not.toHaveBeenCalled();
    });

    it('T3: acepta un video de checklist con durationSeconds >= 300 y lo persiste', async () => {
      const { deps, handler } = buildRecord();
      const videoUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/video_ok.mp4';
      await handler.execute(
        new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'interior', videoUrl, 315),
      );
      expect(deps.returns.addEvidence).toHaveBeenCalledWith(expect.objectContaining({ durationSeconds: 315 }));
    });

    it('T3: exime el video de ALCOHOL_TEST en devolución aunque dure 30 s', async () => {
      const { deps, handler } = buildRecord();
      const videoUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/video_alc.mp4';
      await expect(
        handler.execute(
          new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'ALCOHOL_TEST', videoUrl, 30),
        ),
      ).resolves.toBeDefined();
      expect(deps.returns.addEvidence).toHaveBeenCalledWith(expect.objectContaining({ zone: 'ALCOHOL_TEST', durationSeconds: 30 }));
    });

    it('T3: permite omitir durationSeconds en video de devolución por compatibilidad', async () => {
      const { deps, handler } = buildRecord();
      const videoUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/video_legacy.mp4';
      await expect(
        handler.execute(
          new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'VIDEO', 'interior', videoUrl),
        ),
      ).resolves.toBeDefined();
      expect(deps.returns.addEvidence).toHaveBeenCalledTimes(1);
    });

    it('API-1 / A1: rechaza la 36.ª foto de checklist con 422 CHECKLIST_PHOTO_LIMIT_EXCEEDED y acepta FUEL_LEVEL y ODOMETER', async () => {
      const { deps, handler } = buildRecord();
      deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 0 });
      const err = await handler.execute(record(goodUrl)).catch((e: unknown) => e as any);
      expect(err).toMatchObject({
        httpStatus: 422,
        code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED',
        extra: expect.objectContaining({ currentCount: 35, max: 35 }),
      });
      expect(err.detail).toContain('35 fotos registradas');
      expect(err.detail).toContain('máximo permitido: 35');
      expect(err.detail).toContain('BIOMETRIC_SHEET');
      expect(err.detail).toContain('no cuentan');
      expect(deps.returns.addEvidence).not.toHaveBeenCalled();

      for (const zone of ['FUEL_LEVEL', 'ODOMETER'] as const) {
        const url = `https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/photo_${zone.toLowerCase()}.jpg`;
        await expect(
          handler.execute(new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', zone, url)),
        ).resolves.toBeDefined();
      }
      expect(deps.returns.addEvidence).toHaveBeenCalledTimes(2);
    });

    it('A8 (Hallazgos 3 y 7): normaliza zonas canónicas (interior -> INTERIOR, fuel_level -> FUEL_LEVEL) y aplica tope de 35 fotos / 3 videos correctamente', async () => {
      const { deps, handler } = buildRecord();
      const interiorUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/photo_interior_qa.jpg';
      await handler.execute(
        new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', ' interior ', interiorUrl),
      );
      expect(deps.returns.addEvidence).toHaveBeenCalledWith(
        expect.objectContaining({ zone: 'INTERIOR', objectUrl: interiorUrl }),
      );

      // Con 35 fotos del checklist, fuel_level / odometer en minúsculas siguen exentos y se guardan en mayúsculas
      deps.returns.countEvidenceByType.mockResolvedValue({ photos: 35, videos: 3 });
      const fuelUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/photo_fuel_qa.jpg';
      await handler.execute(
        new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'fuel_level', fuelUrl),
      );
      expect(deps.returns.addEvidence).toHaveBeenLastCalledWith(
        expect.objectContaining({ zone: 'FUEL_LEVEL', objectUrl: fuelUrl }),
      );

      // Pero la 36.ª foto en zona 'interior' sí se rechaza con 422 CHECKLIST_PHOTO_LIMIT_EXCEEDED
      const extraInteriorUrl = 'https://storage.googleapis.com/bucket/companies/comp-1/returns/ret-1/photo_interior_36_qa.jpg';
      await expect(
        handler.execute(
          new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'interior', extraInteriorUrl),
        ),
      ).rejects.toMatchObject({ httpStatus: 422, code: 'CHECKLIST_PHOTO_LIMIT_EXCEEDED' });
    });

    it('A9 (Hallazgo 20): reintenta ante P2034 al registrar evidencia de devolución y responde 503 retryable=true si persiste', async () => {
      const deps = buildDeps({ role: 'CAMPO' });
      deps.returns.findById.mockResolvedValue(buildReturnRecord({ status: 'INSPECCION' }));
      const p2034 = Object.assign(new Error('deadlock detected'), { code: 'P2034' });
      const savedRow = {
        id: 'ev-retry-qa',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-1',
        type: 'PHOTO' as const,
        zone: 'INTERIOR',
        objectUrl: goodUrl,
        uploadedBy: 'uid-1',
        uploadedAt: new Date('2026-10-05T12:00:00Z'),
      };
      (deps.returns as any).addEvidenceWithinChecklistLimits = jest
        .fn()
        .mockRejectedValueOnce(p2034)
        .mockResolvedValueOnce(savedRow);

      const handler = new RecordReturnEvidenceHandler(deps.access, deps.returns, [0, 0]);
      const ok = await handler.execute(
        new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'INTERIOR', goodUrl),
      );
      expect(ok.id).toBe('ev-retry-qa');
      expect((deps.returns as any).addEvidenceWithinChecklistLimits).toHaveBeenCalledTimes(2);

      // Si persiste tras agotar reintentos -> 503 EVIDENCE_RECORD_TRANSIENT_ERROR con retryable: true
      (deps.returns as any).addEvidenceWithinChecklistLimits = jest.fn().mockRejectedValue(p2034);
      await expect(
        handler.execute(
          new RecordReturnEvidenceCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'INTERIOR', goodUrl),
        ),
      ).rejects.toMatchObject({
        status: 503,
        response: {
          code: 'EVIDENCE_RECORD_TRANSIENT_ERROR',
          retryable: true,
        },
      });
    });
  });
});
