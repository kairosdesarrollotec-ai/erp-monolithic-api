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
    prisma.vehicleOperationalRecord.findFirst.mockResolvedValueOnce({
      id: 'rio-1',
      observations: 'Falla en freno de mano',
      performedAt: new Date('2026-11-18T10:00:00Z'),
    });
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
    prisma.vehicleOperationalRecord.findFirst
      .mockResolvedValueOnce({
        id: 'rio-1',
        observations: 'Luces quemadas',
        performedAt: new Date('2026-11-18T10:00:00Z'),
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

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
});
