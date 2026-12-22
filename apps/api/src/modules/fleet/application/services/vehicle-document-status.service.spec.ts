import { VehicleDocumentStatusService, expiredDocumentBlockingReason } from './vehicle-document-status.service';
import { VehicleOperationalAvailabilityService } from './vehicle-operational-availability.service';

// 18-dic-2026 12:00 Lima
const clock = { now: () => new Date('2026-12-18T17:00:00Z') };

function build(rows: Array<{ vehicleId: string; type: string; expiresAt: Date | null }>) {
  const prisma = { vehicleDocument: { findMany: jest.fn().mockResolvedValue(rows) } };
  return { prisma, service: new VehicleDocumentStatusService(prisma as never, clock) };
}

describe('VehicleDocumentStatusService', () => {
  it('consulta los vencidos con fecha < hoy en Lima y solo SOAT / revisión técnica', async () => {
    const { prisma, service } = build([]);
    await service.findExpiredBlocking(['v1']);
    const where = prisma.vehicleDocument.findMany.mock.calls[0][0].where;
    expect(where.type).toEqual({ in: ['SOAT', 'TECHNICAL_REVIEW'] });
    expect(where.expiresAt).toEqual({ lt: new Date('2026-12-18T00:00:00.000Z') });
  });

  it('día de Lima distinto al día UTC: 19-dic 02:00Z sigue siendo 18-dic en Lima', async () => {
    const prisma = { vehicleDocument: { findMany: jest.fn().mockResolvedValue([]) } };
    const service = new VehicleDocumentStatusService(prisma as never, { now: () => new Date('2026-12-19T02:00:00Z') });
    await service.findExpiredBlocking(['v1']);
    expect(prisma.vehicleDocument.findMany.mock.calls[0][0].where.expiresAt).toEqual({
      lt: new Date('2026-12-18T00:00:00.000Z'),
    });
  });

  it('assertNoExpiredBlocking lanza 422 VEHICLE_DOCUMENT_EXPIRED con el mensaje en español', async () => {
    const { service } = build([{ vehicleId: 'v1', type: 'SOAT', expiresAt: new Date('2026-12-10T00:00:00Z') }]);
    await expect(service.assertNoExpiredBlocking('v1')).rejects.toMatchObject({
      code: 'VEHICLE_DOCUMENT_EXPIRED',
      httpStatus: 422,
      detail: 'SOAT vencido el 10/12/2026: no se puede entregar el vehículo',
    });
  });

  it('SOAT y revisión técnica vencidos se informan juntos', async () => {
    const { service } = build([
      { vehicleId: 'v1', type: 'SOAT', expiresAt: new Date('2026-12-10T00:00:00Z') },
      { vehicleId: 'v1', type: 'TECHNICAL_REVIEW', expiresAt: new Date('2026-11-01T00:00:00Z') },
    ]);
    await expect(service.assertNoExpiredBlocking('v1')).rejects.toMatchObject({
      detail: expect.stringContaining('Revisión técnica vencido el 01/11/2026'),
    });
  });

  it('sin documentos vencidos (incluye faltantes) no bloquea', async () => {
    const { service } = build([]);
    await expect(service.assertNoExpiredBlocking('v1')).resolves.toBeUndefined();
  });

  it('summaryByVehicle: vehículo sin filas = INCOMPLETO; con SOAT vencido = VENCIDO', async () => {
    const { service } = build([{ vehicleId: 'v2', type: 'SOAT', expiresAt: new Date('2026-12-17T00:00:00Z') }]);
    const map = await service.summaryByVehicle(['v1', 'v2']);
    expect(map.get('v1')).toBe('INCOMPLETO');
    expect(map.get('v2')).toBe('VENCIDO');
  });

  it('motivo operativo: «No disponible: SOAT vencido el dd/mm/aaaa»', () => {
    expect(expiredDocumentBlockingReason({ type: 'SOAT', expiresAt: new Date('2026-12-10T00:00:00Z') })).toBe(
      'No disponible: SOAT vencido el 10/12/2026',
    );
  });
});

describe('VehicleOperationalAvailabilityService + documentos', () => {
  const prisma = {
    vehicle: { findUnique: jest.fn().mockResolvedValue({ id: 'v1', createdAt: new Date('2026-12-17T10:00:00Z'), status: 'AVAILABLE' }) },
    incident: { findMany: jest.fn().mockResolvedValue([]) },
    vehicleOperationalRecord: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    vehicleFormatReminder: {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({ dueDate: new Date('2026-12-20T04:59:59.999Z') })
        .mockResolvedValueOnce({ dueDate: new Date('2027-01-10T04:59:59.999Z') }),
    },
  };

  it('un SOAT vencido deja el vehículo "No disponible" sin tocar su estado', async () => {
    const documents = {
      findExpiredBlocking: jest
        .fn()
        .mockResolvedValue(new Map([['v1', [{ type: 'SOAT', expiresAt: new Date('2026-12-10T00:00:00Z') }]]])),
    };
    const service = new VehicleOperationalAvailabilityService(prisma as never, clock, documents as never);
    const result = await service.checkAvailability('v1');
    expect(result.available).toBe(false);
    expect(result.blockingReasons).toContain('No disponible: SOAT vencido el 10/12/2026');
  });
});
