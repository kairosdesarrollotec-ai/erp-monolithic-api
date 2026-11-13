import { ListVehicleOperationalRemindersHandler } from './list-vehicle-operational-reminders.handler';
import { BRANCH, COMPANY, buildFleetAccessService } from '../../testing/fleet-test-fixtures';

describe('ListVehicleOperationalRemindersHandler (R5 / C1)', () => {
  it('lists reminders when user has VIEW_VEHICLE_OPERATIONAL_FORMAT', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const reminders = [
      {
        id: 'rem-1',
        vehicleId: 'veh-1',
        vehicle: { plate: 'ABC-123' },
        formatType: 'FORMATO_01_FIVI',
        dueDate: new Date('2026-10-24T00:00:00Z'),
        status: 'PENDING',
        completedRecordId: null,
        completedAt: null,
        createdAt: new Date('2026-10-22T00:00:00Z'),
      },
    ];

    const prisma = {
      vehicleFormatReminder: {
        findMany: jest.fn().mockResolvedValue(reminders),
        count: jest.fn().mockResolvedValue(1),
      },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      vehicleOperationalRecord: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;

    const handler = new ListVehicleOperationalRemindersHandler(access, prisma);
    const result = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      status: 'PENDING',
    });

    expect(result.total).toBe(1);
    expect(result.items[0].plate).toBe('ABC-123');
    expect(result.items[0].formatType).toBe('FORMATO_01_FIVI');
  });

  it('avisa de las unidades activas que nunca registraron FIVI/FITVM, sin duplicar las que ya tienen recordatorio abierto', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const long = new Date('2026-01-01T00:00:00Z');
    const prisma = {
      vehicleFormatReminder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'rem-1', vehicleId: 'veh-1', vehicle: { plate: 'AAA-111' }, formatType: 'FORMATO_01_FIVI',
            dueDate: new Date('2026-10-24T00:00:00Z'), status: 'OVERDUE', completedRecordId: null, completedAt: null, createdAt: long,
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
      vehicle: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'veh-1', plate: 'AAA-111', createdAt: long },
          { id: 'veh-2', plate: 'BBB-222', createdAt: long },
        ]),
      },
      vehicleOperationalRecord: { findMany: jest.fn().mockResolvedValue([{ vehicleId: 'veh-2', formatType: 'FORMATO_03_FITVM' }]) },
    } as any;

    const handler = new ListVehicleOperationalRemindersHandler(access, prisma);
    const result = await handler.execute({ firebaseUid: 'uid-1', companyId: COMPANY, branchId: BRANCH });

    const keys = result.items.map((i) => `${i.vehicleId}:${i.formatType}:${i.status}`);
    expect(keys).toContain('veh-1:FORMATO_03_FITVM:OVERDUE');
    expect(keys).toContain('veh-2:FORMATO_01_FIVI:OVERDUE');
    expect(keys).not.toContain('veh-2:FORMATO_03_FITVM:OVERDUE');
    expect(result.items.filter((i) => i.vehicleId === 'veh-1' && i.formatType === 'FORMATO_01_FIVI')).toHaveLength(1);
    expect(result.total).toBe(3);
  });

  it('throws ForbiddenException when role lacks VIEW_VEHICLE_OPERATIONAL_FORMAT', async () => {
    const { access } = buildFleetAccessService('forbidden');
    const prisma = {} as any;

    const handler = new ListVehicleOperationalRemindersHandler(access, prisma);
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
      }),
    ).rejects.toThrow();
  });
});
