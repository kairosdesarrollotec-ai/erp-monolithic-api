import { ForbiddenException } from '@nestjs/common';
import { GetVehicleMonthlyHandler } from './get-vehicle-monthly.handler';
import { GetVehicleMonthlyQuery } from './get-vehicle-monthly.query';

describe('GetVehicleMonthlyHandler (Bloque E - Controles automáticos)', () => {
  let handler: GetVehicleMonthlyHandler;
  let prismaMock: any;
  let workContextMock: any;
  let matrixAuthMock: any;

  const mockVehicles = [
    { id: 'veh-1', plate: 'ABC-101', brand: 'Toyota', model: 'Yaris' },
    { id: 'veh-2', plate: 'XYZ-202', brand: 'Chevrolet', model: 'Spin' },
    { id: 'veh-3', plate: 'NOP-303', brand: 'Nissan', model: 'Versa' },
  ];

  const mockRentals = (startAt: Date = new Date('2026-10-05T10:00:00Z')) => [
    {
      id: '123e4561-e89b-12d3-a456-426614174000',
      vehicleId: 'veh-1',
      planCode: 'LIBRE',
      startAt,
      expectedEndAt: new Date(startAt.getTime() + 2 * 24 * 3600 * 1000),
      createdAt: startAt,
      cancelNote: null,
      customer: { fullName: 'Juan Pérez' },
      rentalReturn: {
        receivedAt: new Date(startAt.getTime() + 2 * 24 * 3600 * 1000),
        notes: 'Devolución conforme',
      },
    },
    {
      id: '123e4562-e89b-12d3-a456-426614174000',
      vehicleId: 'veh-1',
      planCode: 'NORMAL',
      startAt: new Date(startAt.getTime() + 5 * 24 * 3600 * 1000),
      expectedEndAt: new Date(startAt.getTime() + 8 * 24 * 3600 * 1000),
      createdAt: startAt,
      cancelNote: null,
      customer: { fullName: 'Maria García' },
      rentalReturn: null,
    },
    {
      id: '123e4563-e89b-12d3-a456-426614174000',
      vehicleId: 'veh-2',
      planCode: 'PLUS',
      startAt: new Date(startAt.getTime() + 10 * 24 * 3600 * 1000),
      expectedEndAt: new Date(startAt.getTime() + 12 * 24 * 3600 * 1000),
      createdAt: startAt,
      cancelNote: null,
      customer: { fullName: 'Carlos López' },
      rentalReturn: null,
    },
  ];

  beforeEach(() => {
    prismaMock = {
      vehicle: {
        findMany: jest.fn().mockResolvedValue(mockVehicles),
      },
      rental: {
        findMany: jest.fn().mockResolvedValue(mockRentals()),
      },
    };

    workContextMock = {
      authorize: jest.fn().mockResolvedValue({
        userId: 'user-1',
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        roleId: 'role-gerencia',
      }),
    };

    matrixAuthMock = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    };

    handler = new GetVehicleMonthlyHandler(
      prismaMock,
      workContextMock,
      matrixAuthMock,
    );
  });

  it('@SC-EXP-002.02: Resumen por vehículo agrupa alquileres y muestra vehículos sin alquiler vacíos', async () => {
    const result = await handler.execute(
      new GetVehicleMonthlyQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
    );

    expect(result.companyId).toBe('comp-1');
    expect(result.branchId).toBe('branch-1');
    expect(result.month).toBe('2026-10');
    expect(result.totalVehicles).toBe(3);
    expect(result.vehicles).toHaveLength(3);

    // Vehículo 1 (ABC-101): 2 alquileres
    const v1 = result.vehicles.find((v) => v.vehicleId === 'veh-1');
    expect(v1).toBeDefined();
    expect(v1?.rentalsCount).toBe(2);
    expect(v1?.rentals).toHaveLength(2);
    expect(v1?.rentals[0].code).toBe('ALQ-123E4561');
    expect(v1?.rentals[0].customerName).toBe('Juan Pérez');
    expect(v1?.rentals[0].planName).toBe('Plan Libre');
    expect(v1?.rentals[0].actualReturnAt).toBeDefined();
    expect(v1?.rentals[0].observations).toBe('Devolución conforme');

    // Vehículo 2 (XYZ-202): 1 alquiler
    const v2 = result.vehicles.find((v) => v.vehicleId === 'veh-2');
    expect(v2).toBeDefined();
    expect(v2?.rentalsCount).toBe(1);
    expect(v2?.rentals).toHaveLength(1);
    expect(v2?.rentals[0].customerName).toBe('Carlos López');
    expect(v2?.rentals[0].planName).toBe('Plan Plus');

    // Vehículo 3 (NOP-303): 0 alquileres (aparece vacío)
    const v3 = result.vehicles.find((v) => v.vehicleId === 'veh-3');
    expect(v3).toBeDefined();
    expect(v3?.rentalsCount).toBe(0);
    expect(v3?.rentals).toEqual([]);
  });

  it('sin permiso REPORT.READ_OPERATIONAL responde 403 Forbidden', async () => {
    matrixAuthMock.assertAllowed.mockRejectedValue(
      new ForbiddenException('Permiso REPORT.READ_OPERATIONAL requerido'),
    );

    await expect(
      handler.execute(new GetVehicleMonthlyQuery('uid-1', 'comp-1', 'branch-1', '2026-10')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('cálculo del mes en America/Lima: incluye un alquiler cercano a medianoche UTC perteneciente al mes local', async () => {
    // 2026-11-01T02:00:00Z en UTC es 2026-10-31 21:00 en Lima (pertenece a octubre)
    const lateOctoberLima = new Date('2026-11-01T02:00:00.000Z');
    prismaMock.rental.findMany.mockResolvedValue([mockRentals(lateOctoberLima)[0]]);

    const result = await handler.execute(
      new GetVehicleMonthlyQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
    );

    const queryArg = prismaMock.rental.findMany.mock.calls[0][0];
    expect(queryArg.where.startAt.gte.toISOString()).toBe('2026-10-01T05:00:00.000Z');
    expect(queryArg.where.startAt.lte.toISOString()).toBe('2026-11-01T04:59:59.999Z');
    expect(lateOctoberLima.getTime()).toBeLessThanOrEqual(queryArg.where.startAt.lte.getTime());
    expect(lateOctoberLima.getTime()).toBeGreaterThanOrEqual(queryArg.where.startAt.gte.getTime());

    const v1 = result.vehicles.find((v) => v.vehicleId === 'veh-1');
    expect(v1?.rentalsCount).toBe(1);
  });

  it('aislamiento multiempresa: consulta vehículos y alquileres estrictamente por context.companyId', async () => {
    await handler.execute(new GetVehicleMonthlyQuery('uid-1', 'comp-1', 'branch-1', '2026-10'));

    const vehQueryArg = prismaMock.vehicle.findMany.mock.calls[0][0];
    expect(vehQueryArg.where.operatingCompanyId).toBe('comp-1');

    const rentalQueryArg = prismaMock.rental.findMany.mock.calls[0][0];
    expect(rentalQueryArg.where.operatingCompanyId).toBe('comp-1');
  });
});
