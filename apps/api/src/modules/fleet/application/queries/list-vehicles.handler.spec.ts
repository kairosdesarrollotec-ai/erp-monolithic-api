import { ListVehiclesHandler } from './list-vehicles.handler';
import { ListVehiclesQuery } from './list-vehicles.query';
import { BadRequestException } from '@nestjs/common';
import {
  BRANCH,
  COMPANY,
  ORG,
  buildFleetVehicle,
  buildFleetVehicleRepository,
  buildFleetAccessService,
} from '../../testing/fleet-test-fixtures';

describe('ListVehiclesHandler', () => {
  it('consulta la lista de vehículos con filtros y paginación para el contexto autorizado', async () => {
    const vehicle = buildFleetVehicle();
    const repository = buildFleetVehicleRepository(vehicle);
    const { access, workContext } = buildFleetAccessService();
    const handler = new ListVehiclesHandler(repository, access);

    const query = new ListVehiclesQuery(
      'uid-1',
      COMPANY,
      BRANCH,
      BRANCH,
      'AVAILABLE',
      'Hilux',
      20,
      0,
    );

    const result = await handler.execute(query);

    expect(workContext.authorize).toHaveBeenCalledWith({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
    });
    expect(repository.list).toHaveBeenCalledWith({
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      status: 'AVAILABLE',
      search: 'Hilux',
      limit: 20,
      offset: 0,
    });
    expect(result.items).toHaveLength(1);
    expect(result.total).toBe(1);
  });

  describe('estado informativo del FIVI (fiviDueAt / fiviStatus)', () => {
    it('agrega fiviDueAt y fiviStatus a cada ítem sin afectar operationalAvailable', async () => {
      const vehicle = buildFleetVehicle({ id: 'veh-fivi' });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService();
      const operationalAvailability = {
        checkAvailabilityBatch: jest.fn().mockResolvedValue(new Map([['veh-fivi', { available: true, blockingReasons: [], warnings: [] }]])),
        getFiviStatusBatch: jest.fn().mockResolvedValue(new Map([['veh-fivi', { fiviDueAt: '2026-12-21T21:00:00.000Z', fiviStatus: 'VENCE_HOY' }]])),
      } as any;
      const handler = new ListVehiclesHandler(repository, access, operationalAvailability);

      const result = await handler.execute(new ListVehiclesQuery('uid-1', COMPANY, BRANCH, undefined, undefined, undefined, 50, 0));

      expect(operationalAvailability.getFiviStatusBatch).toHaveBeenCalledWith(['veh-fivi']);
      expect(result.items[0].fiviDueAt).toBe('2026-12-21T21:00:00.000Z');
      expect(result.items[0].fiviStatus).toBe('VENCE_HOY');
      expect(result.items[0].operationalAvailable).toBe(true);
    });

    it('vehículo sin FIVI registrado: fiviDueAt null y SIN_REGISTRO; también con ventana de fechas', async () => {
      const vehicle = buildFleetVehicle({ id: 'veh-nuevo' });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService();
      const operationalAvailability = {
        checkAvailabilityBatch: jest.fn().mockResolvedValue(new Map()),
        getFiviStatusBatch: jest.fn().mockResolvedValue(new Map([['veh-nuevo', { fiviDueAt: null, fiviStatus: 'SIN_REGISTRO' }]])),
      } as any;
      const handler = new ListVehiclesHandler(repository, access, operationalAvailability);

      const result = await handler.execute(
        new ListVehiclesQuery('uid-1', COMPANY, BRANCH, undefined, undefined, undefined, 50, 0, '2026-10-20', '2026-10-25T00:00:00.000Z'),
      );

      expect(result.items[0].fiviDueAt).toBeNull();
      expect(result.items[0].fiviStatus).toBe('SIN_REGISTRO');
    });
  });

  describe('disponibilidad por fechas (availableFrom / availableTo)', () => {
    const FROM = '2026-10-20';
    const TO = '2026-10-25T00:00:00.000Z';

    function setup() {
      const vehicle = buildFleetVehicle();
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService();
      const handler = new ListVehiclesHandler(repository, access);
      const query = (from?: string, to?: string) =>
        new ListVehiclesQuery('uid-1', COMPANY, BRANCH, undefined, undefined, undefined, 50, 0, from, to);
      return { vehicle, repository, handler, query };
    }

    it('sin parámetros no agrega availability ni consulta conflictos', async () => {
      const { repository, handler, query } = setup();

      const result = await handler.execute(query());

      expect(result.items[0]).not.toHaveProperty('availability');
      expect(repository.findConflicts).not.toHaveBeenCalled();
    });

    it('ventana sin conflicto: available true', async () => {
      const { repository, handler, query } = setup();

      const result = await handler.execute(query(FROM, TO));

      expect(repository.findConflicts).toHaveBeenCalledWith(['veh-1'], new Date('2026-10-20T05:00:00.000Z'), new Date(TO), { quoteByDate: true });
      expect(result.items[0].availability).toEqual({ available: true });
    });

    it('date-only se interpreta como medianoche de America/Lima (DEC-TZ-LIMA-001)', async () => {
      const { repository, handler, query } = setup();

      await handler.execute(query('2026-10-20', '2026-10-25'));

      expect(repository.findConflicts).toHaveBeenCalledWith(
        ['veh-1'],
        new Date('2026-10-20T05:00:00.000Z'),
        new Date('2026-10-25T05:00:00.000Z'),
        { quoteByDate: true },
      );
    });

    it('date-time con offset explicito se respeta tal cual', async () => {
      const { repository, handler, query } = setup();

      await handler.execute(query('2026-10-20T23:30:00-05:00', '2026-10-25T00:00:00Z'));

      expect(repository.findConflicts).toHaveBeenCalledWith(
        ['veh-1'],
        new Date('2026-10-21T04:30:00.000Z'),
        new Date('2026-10-25T00:00:00.000Z'),
        { quoteByDate: false },
      );
    });

    it('con solape de commitment informa conflictFrom/conflictTo/conflictSource', async () => {
      const { repository, handler, query } = setup();
      const cFrom = new Date('2026-10-22T00:00:00Z');
      const cTo = new Date('2026-10-28T00:00:00Z');
      repository.findConflicts.mockResolvedValue(
        new Map([['veh-1', { vehicleId: 'veh-1', from: cFrom, to: cTo, source: 'COMMITMENT' as const }]]),
      );

      const result = await handler.execute(query(FROM, TO));

      expect(result.items[0].availability).toEqual({
        available: false,
        conflictFrom: cFrom,
        conflictTo: cTo,
        conflictSource: 'COMMITMENT',
      });
    });

    it('con solape de reserva informa conflictSource RESERVATION', async () => {
      const { repository, handler, query } = setup();
      repository.findConflicts.mockResolvedValue(
        new Map([['veh-1', { vehicleId: 'veh-1', from: new Date(FROM), to: new Date(TO), source: 'RESERVATION' as const }]]),
      );

      const result = await handler.execute(query(FROM, TO));

      expect(result.items[0].availability?.conflictSource).toBe('RESERVATION');
    });

    it('calcula en lote: una sola llamada con todos los ids de la página', async () => {
      const { repository, handler, query } = setup();
      repository.list.mockResolvedValue({
        items: [buildFleetVehicle({ id: 'a' }), buildFleetVehicle({ id: 'b' }), buildFleetVehicle({ id: 'c' })],
        total: 3,
      });

      await handler.execute(query(FROM, TO));

      expect(repository.findConflicts).toHaveBeenCalledTimes(1);
      expect(repository.findConflicts).toHaveBeenCalledWith(['a', 'b', 'c'], expect.any(Date), expect.any(Date), { quoteByDate: true });
    });

    it.each([
      ['solo availableFrom', FROM, undefined],
      ['solo availableTo', undefined, TO],
      ['fecha inválida', 'no-es-fecha', TO],
      ['from igual a to', FROM, FROM],
      ['from posterior a to', '2026-10-30', TO],
    ])('rechaza con 400 INVALID_AVAILABILITY_WINDOW: %s', async (_name, from, to) => {
      const { repository, handler, query } = setup();

      const error = await handler.execute(query(from, to)).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'INVALID_AVAILABILITY_WINDOW' });
      expect(repository.list).not.toHaveBeenCalled();
    });

    it('evalúa la disponibilidad operativa y marca operationalAvailable: false y operationalBlockReason cuando el vehículo tiene bloqueos', async () => {
      const vehicle = buildFleetVehicle({ id: 'veh-bloqueado' });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService();
      const operationalAvailability = {
        checkAvailability: jest.fn().mockResolvedValue({
          available: false,
          blockingReasons: ['No disponible: Formato 01 (FIVI) vencido desde 20/11/2026'],
          warnings: [],
          primaryMessage: 'No disponible: Formato 01 (FIVI) vencido desde 20/11/2026',
        }),
      } as any;
      const handler = new ListVehiclesHandler(repository, access, operationalAvailability);
      const query = new ListVehiclesQuery('uid-1', COMPANY, BRANCH, undefined, undefined, undefined, 50, 0);

      const result = await handler.execute(query);

      expect(operationalAvailability.checkAvailability).toHaveBeenCalledWith('veh-bloqueado');
      expect(result.items[0].operationalAvailable).toBe(false);
      expect(result.items[0].operationalBlockReason).toBe('No disponible: Formato 01 (FIVI) vencido desde 20/11/2026');
    });

    it('cuando se envían fechas y el vehículo tiene bloqueo operativo, availability.available es false y reason indica el motivo', async () => {
      const vehicle = buildFleetVehicle({ id: 'veh-bloqueado' });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService();
      const operationalAvailability = {
        checkAvailability: jest.fn().mockResolvedValue({
          available: false,
          blockingReasons: ['No disponible: Formato 01 (FIVI) vencido desde 20/11/2026'],
          warnings: [],
          primaryMessage: 'No disponible: Formato 01 (FIVI) vencido desde 20/11/2026',
        }),
      } as any;
      const handler = new ListVehiclesHandler(repository, access, operationalAvailability);
      const query = new ListVehiclesQuery('uid-1', COMPANY, BRANCH, undefined, undefined, undefined, 50, 0, FROM, TO);

      const result = await handler.execute(query);

      expect(result.items[0].operationalAvailable).toBe(false);
      expect(result.items[0].availability?.available).toBe(false);
      expect(result.items[0].availability?.reason).toBe('No disponible: Formato 01 (FIVI) vencido desde 20/11/2026');
    });

    it('utiliza checkAvailabilityBatch cuando está disponible para consultar el lote sin N+1', async () => {
      const v1 = buildFleetVehicle({ id: 'veh-1' });
      const v2 = buildFleetVehicle({ id: 'veh-2' });
      const repository = {
        list: jest.fn().mockResolvedValue({ items: [v1, v2], total: 2 }),
        findConflicts: jest.fn().mockResolvedValue(new Map()),
      } as any;
      const { access } = buildFleetAccessService();
      const batchMap = new Map([
        ['veh-1', { available: true, blockingReasons: [], warnings: [] }],
        ['veh-2', { available: false, blockingReasons: ['Formato vencido'], warnings: [], primaryMessage: 'Formato vencido' }],
      ]);
      const operationalAvailability = {
        checkAvailabilityBatch: jest.fn().mockResolvedValue(batchMap),
        checkAvailability: jest.fn(),
      } as any;
      const handler = new ListVehiclesHandler(repository, access, operationalAvailability);
      const query = new ListVehiclesQuery('uid-1', COMPANY, BRANCH, undefined, undefined, undefined, 50, 0);

      const result = await handler.execute(query);

      expect(operationalAvailability.checkAvailabilityBatch).toHaveBeenCalledWith(['veh-1', 'veh-2']);
      expect(operationalAvailability.checkAvailability).not.toHaveBeenCalled();
      expect(result.items[0].operationalAvailable).toBe(true);
      expect(result.items[1].operationalAvailable).toBe(false);
      expect(result.items[1].operationalBlockReason).toBe('Formato vencido');
    });
  });

  describe('18-dic-2026: filtro por transmisión', () => {
    it('pasa transmission al repositorio para listar solo ese tipo (los de transmisión nula no coinciden)', async () => {
      const repository = buildFleetVehicleRepository(buildFleetVehicle({ transmission: 'AUTOMATIC' }));
      const { access } = buildFleetAccessService();
      const handler = new ListVehiclesHandler(repository, access);

      const result = await handler.execute(
        new ListVehiclesQuery('uid-1', COMPANY, BRANCH, BRANCH, undefined, undefined, 20, 0, undefined, undefined, 'AUTOMATIC'),
      );

      expect(repository.list).toHaveBeenCalledWith(expect.objectContaining({ transmission: 'AUTOMATIC' }));
      expect(result.items[0].transmission).toBe('AUTOMATIC');
    });

    it('sin el filtro no se envía transmission (comportamiento actual)', async () => {
      const repository = buildFleetVehicleRepository(buildFleetVehicle());
      const { access } = buildFleetAccessService();
      const handler = new ListVehiclesHandler(repository, access);

      await handler.execute(new ListVehiclesQuery('uid-1', COMPANY, BRANCH, BRANCH));

      expect(repository.list.mock.calls[0][0].transmission).toBeUndefined();
    });
  });
});
