import { NotFoundException } from '@nestjs/common';
import { ListVehicleRioHandler } from './list-vehicle-rio.handler';

describe('ListVehicleRioHandler (Cierre Ola 2 - T6)', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const COMP = '22222222-2222-4222-8222-222222222222';
  const BRANCH = '33333333-3333-4333-8333-333333333333';
  const VEH = '44444444-4444-4444-8444-444444444444';

  const makeRow = (id: string, performedAt: string, overrides: Record<string, unknown> = {}) => ({
    id,
    organizationId: ORG,
    operatingCompanyId: COMP,
    branchId: BRANCH,
    vehicleId: VEH,
    formatType: 'FORMATO_05_RIO',
    processType: 'RENTAL',
    processId: 'rent-1',
    odometerKm: 12000,
    fuelLevelLines: 6,
    data: { autoCreated: true, sourceItem: 'fiv_puertas_capo_cajuela' },
    observations: 'Rayón en puerta delantera',
    observationStatus: 'PENDIENTE',
    severityGrade: 'PENDIENTE_CLASIFICAR',
    sourceFormatType: 'FORMATO_02_FIV',
    sourceRecordId: 'src-rec-1',
    sourceZone: 'EXTERIORES',
    subsanacionAction: null,
    subsanatedBy: null,
    subsanatedByName: null,
    subsanatedAt: null,
    performedBy: 'uid-campo',
    performedAt: new Date(performedAt),
    createdAt: new Date(performedAt),
    ...overrides,
  });

  function buildDeps(rows: any[] = []) {
    const access = {
      authorize: jest.fn().mockResolvedValue({
        scope: { organizationId: ORG, operatingCompanyId: COMP, branchId: BRANCH },
      }),
    } as any;
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: VEH, operatingCompanyId: COMP }),
      },
      vehicleOperationalRecord: {
        findMany: jest.fn().mockResolvedValue(rows),
      },
    } as any;
    const photoStorage = {
      generateSignedReadUrl: jest.fn().mockImplementation(async (u: string) => `${u}?signed=1`),
    } as any;
    const handler = new ListVehicleRioHandler(access, prisma, photoStorage);
    return { access, prisma, photoStorage, handler };
  }

  it('devuelve página de RIO con metadatos de origen y cursor cuando hay más filas', async () => {
    const rows = [
      makeRow('aaaa0001-0000-4000-8000-000000000001', '2026-12-01T15:00:00.000Z'),
      makeRow('aaaa0002-0000-4000-8000-000000000002', '2026-12-01T14:00:00.000Z', {
        observationStatus: 'SUBSANADA',
        severityGrade: 'LEVE',
        subsanacionAction: 'Pulido realizado',
        subsanatedBy: 'uid-ops',
        subsanatedByName: 'Luis Torres',
        subsanatedAt: new Date('2026-12-01T16:00:00.000Z'),
      }),
      makeRow('aaaa0003-0000-4000-8000-000000000003', '2026-12-01T13:00:00.000Z'),
    ];
    const { access, prisma, handler } = buildDeps(rows);

    const res = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMP,
      branchId: BRANCH,
      vehicleId: VEH,
      limit: 2,
    });

    expect(access.authorize).toHaveBeenCalledWith(
      { firebaseUid: 'uid-1', companyId: COMP, branchId: BRANCH },
      'VIEW_VEHICLE_OPERATIONAL_FORMAT',
    );
    expect(prisma.vehicleOperationalRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          vehicleId: VEH,
          operatingCompanyId: COMP,
          formatType: 'FORMATO_05_RIO',
        },
        orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
        take: 3,
      }),
    );
    expect(res.items).toHaveLength(2);
    expect(res.hasMore).toBe(true);
    expect(res.nextCursorPerformedAt).toBe('2026-12-01T14:00:00.000Z');
    expect(res.nextCursorId).toBe('aaaa0002-0000-4000-8000-000000000002');
    expect(res.items[0]).toMatchObject({
      sourceFormatType: 'FORMATO_02_FIV',
      sourceRecordId: 'src-rec-1',
      sourceZone: 'EXTERIORES',
      sourceItem: 'fiv_puertas_capo_cajuela',
      severityGrade: 'PENDIENTE_CLASIFICAR',
      observationStatus: 'PENDIENTE',
    });
    expect(res.items[1]).toMatchObject({
      observationStatus: 'SUBSANADA',
      severityGrade: 'LEVE',
      subsanatedByName: 'Luis Torres',
      subsanatedAt: '2026-12-01T16:00:00.000Z',
    });
  });

  it('aplica filtros de proceso, fechas (date-only en Lima), severidad, estado y cursor keyset', async () => {
    const { prisma, handler } = buildDeps([
      makeRow('aaaa0003-0000-4000-8000-000000000003', '2026-12-01T13:00:00.000Z'),
    ]);

    const res = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMP,
      branchId: BRANCH,
      vehicleId: VEH,
      processType: 'RENTAL',
      processId: 'rent-1',
      from: '2026-12-01',
      to: '2026-12-01',
      severityGrade: 'GRAVE',
      observationStatus: 'PENDIENTE',
      cursorPerformedAt: '2026-12-01T14:00:00.000Z',
      cursorId: 'aaaa0002-0000-4000-8000-000000000002',
      limit: 10,
    });

    expect(res.hasMore).toBe(false);
    expect(res.nextCursorPerformedAt).toBeNull();
    expect(res.nextCursorId).toBeNull();
    expect(prisma.vehicleOperationalRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          formatType: 'FORMATO_05_RIO',
          processType: 'RENTAL',
          processId: 'rent-1',
          severityGrade: 'GRAVE',
          observationStatus: 'PENDIENTE',
          performedAt: {
            gte: new Date('2026-12-01T05:00:00.000Z'),
            lte: new Date('2026-12-02T04:59:59.999Z'),
          },
          OR: [
            { performedAt: { lt: new Date('2026-12-01T14:00:00.000Z') } },
            {
              performedAt: new Date('2026-12-01T14:00:00.000Z'),
              id: { lt: 'aaaa0002-0000-4000-8000-000000000002' },
            },
          ],
        }),
      }),
    );
  });

  it('rechaza cursor incompleto (400 INVALID_CURSOR) y rango invertido (400 INVALID_DATE_RANGE)', async () => {
    const { handler } = buildDeps();

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMP,
        branchId: BRANCH,
        vehicleId: VEH,
        cursorPerformedAt: '2026-12-01T14:00:00.000Z',
      }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_CURSOR' } });

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMP,
        branchId: BRANCH,
        vehicleId: VEH,
        from: '2026-12-05',
        to: '2026-12-01',
      }),
    ).rejects.toMatchObject({ response: { code: 'INVALID_DATE_RANGE' } });
  });

  it('lanza 404 VEHICLE_NOT_FOUND si el vehículo no pertenece a la empresa', async () => {
    const { prisma, handler } = buildDeps();
    prisma.vehicle.findFirst.mockResolvedValue(null);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMP,
        branchId: BRANCH,
        vehicleId: VEH,
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
