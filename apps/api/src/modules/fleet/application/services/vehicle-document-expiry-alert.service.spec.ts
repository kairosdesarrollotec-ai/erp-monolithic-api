import { VehicleDocumentExpiryAlertService } from './vehicle-document-expiry-alert.service';

// 18-dic-2026 12:00 Lima
const NOW = new Date('2026-12-18T17:00:00Z');

const doc = (id: string, type: string, expiresAt: string, plate = 'ABC-123') => ({
  id,
  type,
  expiresAt: new Date(`${expiresAt}T00:00:00Z`),
  organizationId: 'org',
  operatingCompanyId: 'co',
  vehicle: { plate },
});

function build(docs: ReturnType<typeof doc>[], uids = [{ firebaseUid: 'g1', branchId: 'br1' }]) {
  const prisma = {
    vehicleDocument: { findMany: jest.fn().mockResolvedValue(docs) },
    userCompanyAssignment: { findMany: jest.fn().mockResolvedValue(uids) },
    notificationReadModel: { createMany: jest.fn().mockImplementation(({ data }) => Promise.resolve({ count: data.length })) },
  };
  return { prisma, service: new VehicleDocumentExpiryAlertService(prisma as never, { now: () => NOW }) };
}

describe('VehicleDocumentExpiryAlertService', () => {
  it('consulta solo los que vencen entre hoy y hoy+30 de vehículos activos', async () => {
    const { prisma, service } = build([]);
    await service.run();
    const where = prisma.vehicleDocument.findMany.mock.calls[0][0].where;
    expect(where.expiresAt).toEqual({ gte: new Date('2026-12-18T00:00:00.000Z'), lte: new Date('2027-01-17T00:00:00.000Z') });
    expect(where.vehicle).toEqual({ status: { in: ['AVAILABLE', 'RENTED', 'MAINTENANCE'] } });
  });

  it.each([
    ['30 días', '2027-01-17', 30, false],
    ['15 días', '2027-01-02', 15, false],
    ['7 días', '2026-12-25', 7, true],
    ['el mismo día', '2026-12-18', 0, true],
  ])('avisa a Gerencia a los %s con sourceEventId por umbral', async (_label, expiresAt, threshold, escalated) => {
    const { prisma, service } = build([doc('d1', 'SOAT', expiresAt)]);
    const summary = await service.run();
    expect(summary.alertsCreated).toBe(1);
    expect(prisma.userCompanyAssignment.findMany.mock.calls[0][0].where.roleRecord).toEqual({ key: { in: ['GERENCIA'] } });
    const [call] = prisma.notificationReadModel.createMany.mock.calls;
    expect(call[0].skipDuplicates).toBe(true);
    expect(call[0].data[0]).toMatchObject({
      recipientFirebaseUid: 'g1',
      branchId: 'br1',
      notificationType: 'VEHICLE_DOCUMENT_EXPIRING',
      isEscalated: escalated,
      sourceEventId: `vehicle-doc-expiry:d1:${expiresAt}:${threshold}:g1`,
      deepLink: '/flota',
    });
    expect(call[0].data[0].title).toContain('SOAT del vehículo ABC-123');
  });

  it('la misma pasada repetida produce el mismo sourceEventId (idempotente) y un umbral nuevo produce otro', async () => {
    const a = build([doc('d1', 'SOAT', '2027-01-02')]);
    await a.service.run();
    await a.service.run();
    const ids = a.prisma.notificationReadModel.createMany.mock.calls.map((c) => c[0].data[0].sourceEventId);
    expect(ids[0]).toBe(ids[1]);
    const b = build([doc('d1', 'SOAT', '2026-12-25')]);
    await b.service.run();
    expect(b.prisma.notificationReadModel.createMany.mock.calls[0][0].data[0].sourceEventId).not.toBe(ids[0]);
  });

  it('un documento recién cargado que ya está en la ventana de 7 días avisa una vez con el umbral 7', async () => {
    const { prisma, service } = build([doc('d1', 'TECHNICAL_REVIEW', '2026-12-22')]);
    await service.run();
    expect(prisma.notificationReadModel.createMany.mock.calls[0][0].data[0].sourceEventId).toContain(':7:');
    expect(prisma.notificationReadModel.createMany.mock.calls[0][0].data[0].title).toContain('vence en 4 días');
  });

  it('un gerente con varias sedes recibe un solo aviso; sin gerentes no hay avisos', async () => {
    const multi = build([doc('d1', 'SOAT', '2026-12-25')], [
      { firebaseUid: 'g1', branchId: 'br1' },
      { firebaseUid: 'g1', branchId: 'br2' },
    ]);
    await multi.service.run();
    expect(multi.prisma.notificationReadModel.createMany.mock.calls[0][0].data).toHaveLength(1);

    const none = build([doc('d1', 'SOAT', '2026-12-25')], []);
    expect(await none.service.run()).toEqual({ alertsCreated: 0 });
    expect(none.prisma.notificationReadModel.createMany).not.toHaveBeenCalled();
  });
});
