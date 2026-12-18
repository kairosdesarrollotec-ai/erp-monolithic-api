import { FiviAlertService } from './fivi-alert.service';

const lima = (iso: string) => new Date(`${iso}-05:00`);

function build(nowIso: string, opts?: { done?: string[]; uids?: string[] }) {
  const vehicles = [
    { id: 'v1', plate: 'AAA-111', organizationId: 'org', operatingCompanyId: 'co', branchId: 'br1' },
    { id: 'v2', plate: 'BBB-222', organizationId: 'org', operatingCompanyId: 'co', branchId: 'br1' },
    { id: 'v3', plate: 'CCC-333', organizationId: 'org', operatingCompanyId: 'co', branchId: null },
  ];
  const prisma = {
    vehicle: { findMany: jest.fn().mockResolvedValue(vehicles) },
    vehicleOperationalRecord: {
      findMany: jest.fn().mockResolvedValue((opts?.done ?? []).map((vehicleId) => ({ vehicleId }))),
    },
    userCompanyAssignment: {
      findMany: jest.fn().mockResolvedValue((opts?.uids ?? ['u1', 'u2']).map((firebaseUid) => ({ firebaseUid }))),
    },
    notificationReadModel: { createMany: jest.fn().mockImplementation(({ data }) => Promise.resolve({ count: data.length })) },
  };
  const reminders = { run: jest.fn().mockResolvedValue({ created: 1, markedOverdue: 2 }) };
  const service = new FiviAlertService(prisma as never, { now: () => lima(nowIso) }, reminders as never);
  return { service, prisma, reminders };
}

describe('FiviAlertService', () => {
  it('genera recordatorios por empresa y avisa a Gerencia y Campo de la sede por los vehículos sin FIVI', async () => {
    const { service, prisma, reminders } = build('2026-12-14T08:05:00');
    const summary = await service.run();

    expect(reminders.run).toHaveBeenCalledTimes(1);
    expect(reminders.run).toHaveBeenCalledWith('co', 'org');
    expect(summary).toEqual({ remindersCreated: 1, remindersMarkedOverdue: 2, alertsCreated: 2 });

    const roleFilter = prisma.userCompanyAssignment.findMany.mock.calls[0][0].where.roleRecord;
    expect(roleFilter).toEqual({ key: { in: ['GERENCIA', 'CAMPO'] } });

    const data = prisma.notificationReadModel.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(2);
    expect(data[0]).toMatchObject({
      branchId: 'br1',
      notificationType: 'FIVI_PENDING',
      isEscalated: false,
      deepLink: '/flota',
      sourceEventId: 'fivi-alert:2026-12-14:08:00:br1:u1',
    });
    expect(data[0].title).toContain('2 vehículo(s)');
    expect(data[0].title).toContain('AAA-111, BBB-222');
    expect(data[0].title).toContain('16:00');
  });

  it('no avisa por vehículos que ya tienen FIVI hoy ni por los que no tienen sede', async () => {
    const { service, prisma } = build('2026-12-14T12:00:00', { done: ['v1'] });
    await service.run();
    const data = prisma.notificationReadModel.createMany.mock.calls[0][0].data;
    expect(data[0].title).toContain('1 vehículo(s)');
    expect(data[0].title).toContain('BBB-222');
    expect(data[0].title).not.toContain('AAA-111');
    expect(data[0].title).not.toContain('CCC-333');
  });

  it('el aviso de las 15:40 es el último y se marca escalado', async () => {
    const { service, prisma } = build('2026-12-14T15:41:00');
    await service.run();
    const data = prisma.notificationReadModel.createMany.mock.calls[0][0].data;
    expect(data[0].isEscalated).toBe(true);
    expect(data[0].sourceEventId).toBe('fivi-alert:2026-12-14:15:40:br1:u1');
    expect(data[0].title).toContain('Último aviso FIVI');
    expect(data[0].title).toContain('20 minutos');
  });

  it('si todos los vehículos de la sede ya tienen FIVI no emite avisos', async () => {
    const { service, prisma } = build('2026-12-14T12:00:00', { done: ['v1', 'v2'] });
    const summary = await service.run();
    expect(summary.alertsCreated).toBe(0);
    expect(prisma.notificationReadModel.createMany).not.toHaveBeenCalled();
  });

  it('fuera de lunes, miércoles y viernes o después de las 16:00 solo genera recordatorios, sin avisos', async () => {
    for (const iso of ['2026-12-15T12:00:00', '2026-12-14T16:30:00']) {
      const { service, prisma, reminders } = build(iso);
      const summary = await service.run();
      expect(reminders.run).toHaveBeenCalled();
      expect(summary.alertsCreated).toBe(0);
      expect(prisma.notificationReadModel.createMany).not.toHaveBeenCalled();
    }
  });

  it('sin usuarios Gerencia o Campo en la sede no emite avisos', async () => {
    const { service, prisma } = build('2026-12-14T12:00:00', { uids: [] });
    const summary = await service.run();
    expect(summary.alertsCreated).toBe(0);
    expect(prisma.notificationReadModel.createMany).not.toHaveBeenCalled();
  });
});
