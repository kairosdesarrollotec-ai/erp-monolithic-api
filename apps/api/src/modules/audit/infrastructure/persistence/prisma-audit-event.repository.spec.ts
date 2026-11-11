import { PrismaAuditEventRepository, sanitizeAuditValue } from './prisma-audit-event.repository';
import { PrismaService } from '../../../../common/persistence/prisma.service';

describe('PrismaAuditEventRepository & sanitizeAuditValue (O-35 / A2)', () => {
  describe('sanitizeAuditValue', () => {
    it('remueve query string si contiene X-Goog-Signature', () => {
      const url =
        'https://storage.googleapis.com/kairos-bucket/vehicle-photos/hilux.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test&X-Goog-Date=20261105T120000Z&X-Goog-Expires=3600&X-Goog-SignedHeaders=host&X-Goog-Signature=abcdef123456';
      expect(sanitizeAuditValue(url)).toBe(
        'https://storage.googleapis.com/kairos-bucket/vehicle-photos/hilux.jpg',
      );
    });

    it('remueve query string si contiene token=', () => {
      const url =
        'https://firebasestorage.googleapis.com/v0/b/kairos.appspot.com/o/doc.pdf?alt=media&token=sec-token-12345';
      expect(sanitizeAuditValue(url)).toBe(
        'https://firebasestorage.googleapis.com/v0/b/kairos.appspot.com/o/doc.pdf',
      );
    });

    it('redacta token= si no hay query string estandar', () => {
      const text = 'Authorization header was bearer token=secret_abc123';
      expect(sanitizeAuditValue(text)).toBe('Authorization header was bearer token=[REDACTED]');
    });

    it('conserva URLs limpias o valores normales sin alterar', () => {
      expect(sanitizeAuditValue('https://storage.googleapis.com/bucket/photo.jpg')).toBe(
        'https://storage.googleapis.com/bucket/photo.jpg',
      );
      expect(sanitizeAuditValue(123)).toBe(123);
      expect(sanitizeAuditValue(true)).toBe(true);
      expect(sanitizeAuditValue(null)).toBeNull();
      expect(sanitizeAuditValue(undefined)).toBeUndefined();
    });

    it('sanea recursivamente objetos y arreglos anidados', () => {
      const payload = {
        vehicleId: 'veh-1',
        photoUrl: {
          from: 'https://storage.googleapis.com/bucket/old.jpg?X-Goog-Signature=sig1',
          to: 'https://storage.googleapis.com/bucket/new.jpg?X-Goog-Signature=sig2',
        },
        evidences: [
          'https://storage.googleapis.com/bucket/ev1.jpg?token=tok1',
          'https://storage.googleapis.com/bucket/ev2.jpg',
        ],
      };

      const sanitized = sanitizeAuditValue(payload) as typeof payload;

      expect(sanitized.photoUrl.from).toBe('https://storage.googleapis.com/bucket/old.jpg');
      expect(sanitized.photoUrl.to).toBe('https://storage.googleapis.com/bucket/new.jpg');
      expect(sanitized.evidences[0]).toBe('https://storage.googleapis.com/bucket/ev1.jpg');
      expect(sanitized.evidences[1]).toBe('https://storage.googleapis.com/bucket/ev2.jpg');
      expect(JSON.stringify(sanitized)).not.toContain('X-Goog-Signature');
      expect(JSON.stringify(sanitized)).not.toContain('token=');
    });
  });

  describe('PrismaAuditEventRepository recording', () => {
    let repo: PrismaAuditEventRepository;
    let createMock: jest.Mock;
    let findManyMock: jest.Mock;

    beforeEach(() => {
      createMock = jest.fn().mockResolvedValue({ id: 'evt-1' });
      findManyMock = jest.fn().mockResolvedValue([]);
      const prismaService = {
        auditEvent: {
          create: createMock,
          findMany: findManyMock,
        },
      } as unknown as PrismaService;
      repo = new PrismaAuditEventRepository(prismaService);
    });

    it('recordFleetEvent sanea payload con X-Goog-Signature antes de persistir en base de datos', async () => {
      await repo.recordFleetEvent({
        organizationId: 'org-1',
        actorUserId: 'usr-1',
        vehicleId: 'veh-1',
        action: 'VEHICLE_UPDATED',
        changes: {
          photoUrl: {
            from: null,
            to: 'https://storage.googleapis.com/bucket/hilux.jpg?X-Goog-Algorithm=GOOG4&X-Goog-Signature=evil-sig',
          },
        },
      });

      expect(createMock).toHaveBeenCalledTimes(1);
      const callData = createMock.mock.calls[0][0].data;
      expect(callData.changes.photoUrl.to).toBe('https://storage.googleapis.com/bucket/hilux.jpg');
      expect(JSON.stringify(callData.changes)).not.toContain('X-Goog-Signature');
      expect(JSON.stringify(callData.changes)).not.toContain('evil-sig');
    });

    it('listEvents sanea registros con URLs firmadas historicas al leer', async () => {
      findManyMock.mockResolvedValueOnce([
        {
          id: 'evt-hist',
          organizationId: 'org-1',
          actorUserId: 'usr-1',
          entityType: 'vehicle',
          entityId: 'veh-1',
          action: 'VEHICLE_UPDATED',
          changes: {
            photoUrl: 'https://storage.googleapis.com/bucket/old.jpg?X-Goog-Signature=old-sig',
          },
          createdAt: new Date(),
        },
      ]);

      const events = await repo.listEvents({ organizationId: 'org-1' });

      expect(events).toHaveLength(1);
      expect(events[0].changes).toEqual({
        photoUrl: 'https://storage.googleapis.com/bucket/old.jpg',
      });
      expect(JSON.stringify(events[0].changes)).not.toContain('X-Goog-Signature');
    });
  });
});
