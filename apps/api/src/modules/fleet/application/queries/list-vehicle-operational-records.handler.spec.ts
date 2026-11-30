import { ListVehicleOperationalRecordsHandler } from './list-vehicle-operational-records.handler';
import { BRANCH, COMPANY, buildFleetAccessService } from '../../testing/fleet-test-fixtures';
import { NotFoundException } from '@nestjs/common';

describe('ListVehicleOperationalRecordsHandler (R5 / C1)', () => {
  it('lists records when user has VIEW_VEHICLE_OPERATIONAL_FORMAT', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const subsanatedAt = new Date('2026-10-24T15:00:00Z');
    const records = [
      {
        id: 'rec-1',
        vehicleId: 'veh-1',
        formatType: 'FORMATO_05_RIO',
        processType: 'RENTAL',
        processId: 'rent-100',
        odometerKm: 50000,
        fuelLevelLines: 8,
        data: { rio_obs: 'Faro roto' },
        observations: 'Faro delantero roto',
        observationStatus: 'SUBSANADA',
        subsanacionAction: 'Se cambió el faro por repuesto original',
        subsanatedBy: 'uid-admin',
        subsanatedByName: 'Admin General',
        subsanatedAt,
        performedBy: 'Inspector',
        performedAt: new Date('2026-10-23T10:00:00Z'),
        createdAt: new Date('2026-10-23T10:00:00Z'),
      },
    ];

    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1' }),
      },
      vehicleOperationalRecord: {
        findMany: jest.fn().mockResolvedValue(records),
        count: jest.fn().mockResolvedValue(1),
      },
    } as any;

    const handler = new ListVehicleOperationalRecordsHandler(access, prisma);
    const result = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
    });

    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].formatType).toBe('FORMATO_05_RIO');
    expect(result.items[0].observationStatus).toBe('SUBSANADA');
    expect(result.items[0].subsanacionAction).toBe('Se cambió el faro por repuesto original');
    expect(result.items[0].subsanatedBy).toBe('uid-admin');
    expect(result.items[0].subsanatedByName).toBe('Admin General');
    expect(result.items[0].subsanatedAt).toEqual(subsanatedAt);
    expect(result.items[0].detail).toBe('Faro delantero roto');
  });

  it('filters by observationStatus and severityGrade (T6)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const records = [
      {
        id: 'rec-rio-1',
        vehicleId: 'veh-1',
        formatType: 'FORMATO_05_RIO',
        processType: 'RENTAL',
        processId: 'rent-100',
        odometerKm: 50000,
        fuelLevelLines: 8,
        data: {},
        observations: 'Abolladura leve',
        observationStatus: 'PENDIENTE',
        severityGrade: 'LEVE',
        subsanacionAction: null,
        subsanatedBy: null,
        subsanatedByName: null,
        subsanatedAt: null,
        performedBy: 'Inspector',
        performedAt: new Date('2026-10-23T10:00:00Z'),
        createdAt: new Date('2026-10-23T10:00:00Z'),
      },
    ];

    const findManyMock = jest.fn().mockResolvedValue(records);
    const countMock = jest.fn().mockResolvedValue(1);
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1' }),
      },
      vehicleOperationalRecord: {
        findMany: findManyMock,
        count: countMock,
      },
    } as any;

    const handler = new ListVehicleOperationalRecordsHandler(access, prisma);
    const result = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_05_RIO',
      observationStatus: 'PENDIENTE',
      severityGrade: 'LEVE',
    });

    expect(result.total).toBe(1);
    expect(result.items[0].severityGrade).toBe('LEVE');
    expect(result.items[0].observationStatus).toBe('PENDIENTE');
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          formatType: 'FORMATO_05_RIO',
          observationStatus: 'PENDIENTE',
          severityGrade: 'LEVE',
        }),
      }),
    );
  });

  it('expone detail derivado para RLV y Mantenimiento sin observaciones', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const base = {
      vehicleId: 'veh-1', processType: null, processId: null, odometerKm: null, fuelLevelLines: null,
      observations: null, observationStatus: null, subsanacionAction: null, subsanatedBy: null,
      subsanatedByName: null, subsanatedAt: null, performedBy: 'Op', performedAt: new Date(), createdAt: new Date(),
    };
    const prisma = {
      vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'veh-1' }) },
      vehicleOperationalRecord: {
        findMany: jest.fn().mockResolvedValue([
          { ...base, id: 'a', formatType: 'FORMATO_07_RLV', data: { tipoLimpieza: 'Interior', costo: 15 } },
          { ...base, id: 'b', formatType: 'FORMATO_09_MANTENIMIENTO', data: { motivoIngreso: 'Cambio de aceite' } },
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
    } as any;
    const handler = new ListVehicleOperationalRecordsHandler(access, prisma);
    const result = await handler.execute({ firebaseUid: 'uid-1', companyId: COMPANY, branchId: BRANCH, vehicleId: 'veh-1' });
    expect(result.items[0].detail).toBe('Interior - S/ 15.00');
    expect(result.items[1].detail).toBe('Cambio de aceite');
  });

  it('throws NotFoundException if vehicle does not exist', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    } as any;

    const handler = new ListVehicleOperationalRecordsHandler(access, prisma);
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-inexistente',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws ForbiddenException when role lacks VIEW_VEHICLE_OPERATIONAL_FORMAT', async () => {
    // MECANICO is not in FLEET_READ_ROLES
    const { access } = buildFleetAccessService('forbidden');
    const prisma = {} as any;

    const handler = new ListVehicleOperationalRecordsHandler(access, prisma);
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
      }),
    ).rejects.toThrow();
  });
});
