import { VehicleOperationalAvailabilityService } from './vehicle-operational-availability.service';

describe('VehicleOperationalAvailabilityService', () => {
  const clock = { now: () => new Date('2026-11-20T12:00:00Z') };

  const createMocks = () => ({
    vehicle: {
      findUnique: jest.fn(),
    },
    incident: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    vehicleOperationalRecord: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    vehicleFormatReminder: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  });

  it('returns unavailable if vehicle is not found', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue(null);

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-not-found');

    expect(result.available).toBe(false);
    expect(result.primaryMessage).toBe('Vehículo no encontrado.');
  });

  it('returns available for clean vehicle with recent formats and no incidents', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-19T10:00:00Z'),
      status: 'AVAILABLE',
    });
    // FIVI open reminder due tomorrow
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') }) // open FIVI
      .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') }); // open FITVM

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(true);
    expect(result.blockingReasons).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  it('blocks vehicle if it has an active GRAVE incident in ABIERTA', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-19T10:00:00Z'),
      status: 'AVAILABLE',
    });
    prisma.incident.findMany.mockResolvedValue([
      { id: 'inc-grave-1', severity: 'GRAVE', status: 'ABIERTA', description: 'Choque frontal severo' },
    ]);
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
      .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.blockingIncidentId).toBe('inc-grave-1');
    expect(result.blockingReasons[0]).toContain('No disponible: Incidente GRAVE abierta (Choque frontal severo)');
  });

  it('blocks vehicle if it has an active GRAVE incident in VIA_LEGAL', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-19T10:00:00Z'),
      status: 'AVAILABLE',
    });
    prisma.incident.findMany.mockResolvedValue([
      { id: 'inc-legal-1', severity: 'GRAVE', status: 'VIA_LEGAL', description: 'Pérdida de llave / denuncia policial' },
    ]);
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
      .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.blockingIncidentId).toBe('inc-legal-1');
    expect(result.blockingReasons[0]).toContain('No disponible: Incidente GRAVE en vía legal (Pérdida de llave / denuncia policial)');
  });

  it('does NOT block vehicle on LEVE incident, emits warning instead', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-19T10:00:00Z'),
      status: 'AVAILABLE',
    });
    prisma.incident.findMany.mockResolvedValue([
      { id: 'inc-leve-1', severity: 'LEVE', status: 'ABIERTA', description: 'Raspón superficial guardafango' },
    ]);
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
      .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(true);
    expect(result.blockingReasons).toHaveLength(0);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('Advertencia: Incidente LEVE abierto (Raspón superficial guardafango)');
  });

  it('blocks vehicle if Formato 05 (RIO) has observationStatus PENDIENTE', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-19T10:00:00Z'),
      status: 'AVAILABLE',
    });
    prisma.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
      {
        id: 'rio-1',
        observations: 'Falla en freno de mano',
        performedAt: new Date('2026-11-18T10:00:00Z'),
        severityGrade: 'GRAVE',
      },
    ]);
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
      .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.blockingReasons).toContain('No disponible: Formato 05 (RIO) con observación pendiente de subsanación');
  });

  it('blocks vehicle when open FIVI reminder is overdue', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-10T10:00:00Z'),
      status: 'AVAILABLE',
    });
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-15T04:59:59.999Z') }) // overdue FIVI
      .mockResolvedValueOnce({ dueDate: new Date('2026-12-10T04:59:59.999Z') });

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.primaryMessage).toContain('No disponible: Formato 01 (FIVI) vencido desde');
  });

  it('blocks vehicle when no open FIVI exists and vehicle has never been inspected (sin registrar desde createdAt)', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-11-10T10:00:00Z'), // 10 days ago
      status: 'AVAILABLE',
    });
    // no open reminders
    prisma.vehicleFormatReminder.findFirst.mockResolvedValue(null);
    // no previous records
    prisma.vehicleOperationalRecord.findFirst.mockResolvedValue(null);

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.blockingReasons.some(r => r.includes('Formato 01 (FIVI) sin registrar desde'))).toBe(true);
    expect(result.blockingReasons.some(r => r.includes('Formato 03 (FITVM) sin registrar desde'))).toBe(false); // FITVM 30 days not passed yet
  });

  it('blocks vehicle when no open FITVM exists and 30 days have passed without inspection', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-09-01T10:00:00Z'), // > 30 days ago
      status: 'AVAILABLE',
    });
    prisma.vehicleFormatReminder.findFirst.mockResolvedValue(null);
    prisma.vehicleOperationalRecord.findFirst.mockResolvedValue(null);

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.blockingReasons.some(r => r.includes('Formato 03 (FITVM) sin registrar desde'))).toBe(true);
  });

  it('combines multiple blocking reasons in primaryMessage joined by "; "', async () => {
    const prisma = createMocks();
    prisma.vehicle.findUnique.mockResolvedValue({
      id: 'veh-1',
      createdAt: new Date('2026-10-01T10:00:00Z'),
      status: 'AVAILABLE',
    });
    // Formato 05 pendiente
    prisma.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
      {
        id: 'rio-1',
        observations: 'Luces quemadas',
        performedAt: new Date('2026-11-18T10:00:00Z'),
        severityGrade: 'PENDIENTE_CLASIFICAR',
      },
    ]);

    // Open FIVI overdue
    prisma.vehicleFormatReminder.findFirst
      .mockResolvedValueOnce({ dueDate: new Date('2026-11-15T04:59:59.999Z') })
      .mockResolvedValueOnce(null);

    const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
    const result = await service.checkAvailability('veh-1');

    expect(result.available).toBe(false);
    expect(result.blockingReasons.length).toBeGreaterThanOrEqual(2);
    expect(result.primaryMessage).toContain('Formato 05 (RIO) con observación pendiente');
    expect(result.primaryMessage).toContain('Formato 01 (FIVI) vencido desde');
    expect(result.primaryMessage).toContain('; ');
  });

  describe('gravedad del RIO pendiente', () => {
    const buildVehicleMocks = () => {
      const prisma = createMocks();
      prisma.vehicle.findUnique.mockResolvedValue({
        id: 'veh-1',
        createdAt: new Date('2026-11-19T10:00:00Z'),
        status: 'AVAILABLE',
      });
      prisma.vehicleFormatReminder.findFirst
        .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
        .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });
      return prisma;
    };

    it.each(['LEVE', 'MODERADA'])('un RIO %s pendiente no bloquea y queda como advertencia', async (severityGrade) => {
      const prisma = buildVehicleMocks();
      prisma.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
        { id: 'rio-1', observations: 'Rayón', performedAt: new Date('2026-11-18T10:00:00Z'), severityGrade },
      ]);

      const result = await new VehicleOperationalAvailabilityService(prisma as any, clock).checkAvailability('veh-1');

      expect(result.available).toBe(true);
      expect(result.blockingReasons).toHaveLength(0);
      expect(result.warnings.some((w) => w.includes('RIO'))).toBe(true);
    });

    it('un RIO GRAVE pendiente bloquea aunque haya otros leves', async () => {
      const prisma = buildVehicleMocks();
      prisma.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
        { id: 'rio-1', observations: 'Rayón', performedAt: new Date('2026-11-18T10:00:00Z'), severityGrade: 'LEVE' },
        { id: 'rio-2', observations: 'Freno', performedAt: new Date('2026-11-18T11:00:00Z'), severityGrade: 'GRAVE' },
      ]);

      const result = await new VehicleOperationalAvailabilityService(prisma as any, clock).checkAvailability('veh-1');

      expect(result.available).toBe(false);
      expect(result.blockingReasons).toContain('No disponible: Formato 05 (RIO) con observación pendiente de subsanación');
    });

    it('un RIO sin clasificar sigue bloqueando hasta que Gerencia lo clasifique', async () => {
      const prisma = buildVehicleMocks();
      prisma.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
        { id: 'rio-1', observations: 'Algo', performedAt: new Date('2026-11-18T10:00:00Z'), severityGrade: null },
      ]);

      const result = await new VehicleOperationalAvailabilityService(prisma as any, clock).checkAvailability('veh-1');

      expect(result.available).toBe(false);
    });
  });

  describe('getFiviStatusBatch (estado informativo, no bloquea)', () => {
    it('reloj viernes 07:00 Lima: último FIVI el miércoles -> VENCE_HOY (viernes 16:00 Lima = 21:00Z); sin registros -> SIN_REGISTRO', async () => {
      const prisma = {
        vehicleOperationalRecord: {
          findMany: jest.fn().mockResolvedValue([{ vehicleId: 'veh-1', performedAt: new Date('2026-11-18T10:00:00Z') }]),
        },
      };
      const service = new VehicleOperationalAvailabilityService(prisma as any, clock);

      const map = await service.getFiviStatusBatch(['veh-1', 'veh-2']);

      expect(map.get('veh-1')).toEqual({ fiviDueAt: '2026-11-20T21:00:00.000Z', fiviStatus: 'VENCE_HOY' });
      expect(map.get('veh-2')).toEqual({ fiviDueAt: null, fiviStatus: 'SIN_REGISTRO' });
      expect(prisma.vehicleOperationalRecord.findMany).toHaveBeenCalledTimes(1);
    });

    it('último FIVI el viernes anterior -> VENCIDO; sin ids no consulta', async () => {
      const prisma = {
        vehicleOperationalRecord: {
          findMany: jest.fn().mockResolvedValue([{ vehicleId: 'veh-1', performedAt: new Date('2026-11-13T15:00:00Z') }]),
        },
      };
      const service = new VehicleOperationalAvailabilityService(prisma as any, clock);

      // 2026-11-13 es viernes -> vencía el lunes 2026-11-16 16:00 Lima (21:00Z); ya pasó.
      const map = await service.getFiviStatusBatch(['veh-1']);
      expect(map.get('veh-1')).toEqual({ fiviDueAt: '2026-11-16T21:00:00.000Z', fiviStatus: 'VENCIDO' });

      prisma.vehicleOperationalRecord.findMany.mockClear();
      expect((await service.getFiviStatusBatch([])).size).toBe(0);
      expect(prisma.vehicleOperationalRecord.findMany).not.toHaveBeenCalled();
    });
  });

  describe('checkAvailabilityBatch (Batching / Sin N+1)', () => {
    const createBatchMocks = () => ({
      vehicle: {
        findMany: jest.fn(),
      },
      incident: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      vehicleOperationalRecord: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      vehicleFormatReminder: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    });

    it('returns empty Map when empty array is passed without querying DB', async () => {
      const prisma = createBatchMocks();
      const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
      const result = await service.checkAvailabilityBatch([]);

      expect(result.size).toBe(0);
      expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
      expect(prisma.incident.findMany).not.toHaveBeenCalled();
    });

    it('marks non-existent vehicle as not found in batch', async () => {
      const prisma = createBatchMocks();
      prisma.vehicle.findMany.mockResolvedValue([]);

      const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
      const result = await service.checkAvailabilityBatch(['veh-ghost']);

      expect(result.size).toBe(1);
      const check = result.get('veh-ghost')!;
      expect(check.available).toBe(false);
      expect(check.primaryMessage).toBe('Vehículo no encontrado.');
    });

    it('ejecuta exactamente un número fijo de queries a la base independientemente del tamaño del lote (1, 5, 20 vehículos)', async () => {
      for (const count of [1, 5, 20]) {
        const prisma = createBatchMocks();
        const ids = Array.from({ length: count }, (_, i) => `veh-${i + 1}`);
        prisma.vehicle.findMany.mockResolvedValue(
          ids.map(id => ({ id, createdAt: new Date('2026-11-19T10:00:00Z'), status: 'AVAILABLE' })),
        );
        prisma.vehicleFormatReminder.findMany.mockResolvedValue(
          ids.flatMap(id => [
            { vehicleId: id, formatType: 'FORMATO_01_FIVI', dueDate: new Date('2026-11-21T04:59:59.999Z') },
            { vehicleId: id, formatType: 'FORMATO_03_FITVM', dueDate: new Date('2026-12-19T04:59:59.999Z') },
          ]),
        );

        const service = new VehicleOperationalAvailabilityService(prisma as any, clock);
        const result = await service.checkAvailabilityBatch(ids);

        expect(result.size).toBe(count);
        // Debe ejecutar exactamente:
        // 1 query a vehicle
        // 1 query a incident
        // 1 query a vehicleOperationalRecord (RIO)
        // 1 query a vehicleFormatReminder (FIVI/FITVM)
        // 1 query a vehicleOperationalRecord (formatos anteriores)
        expect(prisma.vehicle.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.incident.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.vehicleOperationalRecord.findMany).toHaveBeenCalledTimes(2);
        expect(prisma.vehicleFormatReminder.findMany).toHaveBeenCalledTimes(1);
        const totalQueries =
          prisma.vehicle.findMany.mock.calls.length +
          prisma.incident.findMany.mock.calls.length +
          prisma.vehicleOperationalRecord.findMany.mock.calls.length +
          prisma.vehicleFormatReminder.findMany.mock.calls.length;
        expect(totalQueries).toBe(5);
      }
    });

    it('produce exactamente los mismos resultados y mensajes que la evaluación individual', async () => {
      // Configuramos 3 vehículos con distintas condiciones:
      // veh-ok: disponible con recordatorios al día
      // veh-grave: bloqueado por incidente GRAVE
      // veh-rio: bloqueado por observación pendiente Formato 05 RIO
      const prismaIndividual = createMocks();
      const prismaBatch = createBatchMocks();

      const vehOk = { id: 'veh-ok', createdAt: new Date('2026-11-19T10:00:00Z'), status: 'AVAILABLE' };
      const vehGrave = { id: 'veh-grave', createdAt: new Date('2026-11-19T10:00:00Z'), status: 'AVAILABLE' };
      const vehRio = { id: 'veh-rio', createdAt: new Date('2026-11-19T10:00:00Z'), status: 'AVAILABLE' };

      // Configuración individual para veh-ok
      prismaIndividual.vehicle.findUnique.mockResolvedValueOnce(vehOk);
      prismaIndividual.incident.findMany.mockResolvedValueOnce([]);
      prismaIndividual.vehicleFormatReminder.findFirst
        .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') }) // FIVI
        .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') }); // FITVM

      const serviceInd = new VehicleOperationalAvailabilityService(prismaIndividual as any, clock);
      const resIndOk = await serviceInd.checkAvailability('veh-ok');

      // Configuración individual para veh-grave
      prismaIndividual.vehicle.findUnique.mockResolvedValueOnce(vehGrave);
      prismaIndividual.incident.findMany.mockResolvedValueOnce([
        { id: 'inc-1', severity: 'GRAVE', status: 'ABIERTA', description: 'Choque múltiple' },
      ]);
      prismaIndividual.vehicleFormatReminder.findFirst
        .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
        .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });

      const resIndGrave = await serviceInd.checkAvailability('veh-grave');

      // Configuración individual para veh-rio
      prismaIndividual.vehicle.findUnique.mockResolvedValueOnce(vehRio);
      prismaIndividual.incident.findMany.mockResolvedValueOnce([]);
      prismaIndividual.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
        { id: 'rio-1', observations: 'Fuga de aceite', severityGrade: 'GRAVE' }, // RIO pendiente grave
      ]);
      prismaIndividual.vehicleFormatReminder.findFirst
        .mockResolvedValueOnce({ dueDate: new Date('2026-11-21T04:59:59.999Z') })
        .mockResolvedValueOnce({ dueDate: new Date('2026-12-19T04:59:59.999Z') });

      const resIndRio = await serviceInd.checkAvailability('veh-rio');

      // Ahora ejecutamos la consulta agrupada batch con los 3 vehículos
      prismaBatch.vehicle.findMany.mockResolvedValue([vehOk, vehGrave, vehRio]);
      prismaBatch.incident.findMany.mockResolvedValue([
        { id: 'inc-1', severity: 'GRAVE', status: 'ABIERTA', description: 'Choque múltiple', rental: { vehicleId: 'veh-grave' } },
      ]);
      prismaBatch.vehicleOperationalRecord.findMany
        .mockResolvedValueOnce([{ vehicleId: 'veh-rio', id: 'rio-1', observations: 'Fuga de aceite', severityGrade: 'GRAVE' }]) // RIO query
        .mockResolvedValueOnce([]); // past records query
      prismaBatch.vehicleFormatReminder.findMany.mockResolvedValue([
        { vehicleId: 'veh-ok', formatType: 'FORMATO_01_FIVI', dueDate: new Date('2026-11-21T04:59:59.999Z') },
        { vehicleId: 'veh-ok', formatType: 'FORMATO_03_FITVM', dueDate: new Date('2026-12-19T04:59:59.999Z') },
        { vehicleId: 'veh-grave', formatType: 'FORMATO_01_FIVI', dueDate: new Date('2026-11-21T04:59:59.999Z') },
        { vehicleId: 'veh-grave', formatType: 'FORMATO_03_FITVM', dueDate: new Date('2026-12-19T04:59:59.999Z') },
        { vehicleId: 'veh-rio', formatType: 'FORMATO_01_FIVI', dueDate: new Date('2026-11-21T04:59:59.999Z') },
        { vehicleId: 'veh-rio', formatType: 'FORMATO_03_FITVM', dueDate: new Date('2026-12-19T04:59:59.999Z') },
      ]);

      const serviceBatch = new VehicleOperationalAvailabilityService(prismaBatch as any, clock);
      const batchMap = await serviceBatch.checkAvailabilityBatch(['veh-ok', 'veh-grave', 'veh-rio']);

      // Verificamos equivalencia exacta
      expect(batchMap.get('veh-ok')).toEqual(resIndOk);
      expect(batchMap.get('veh-grave')).toEqual(resIndGrave);
      expect(batchMap.get('veh-rio')).toEqual(resIndRio);
    });
  });
});
