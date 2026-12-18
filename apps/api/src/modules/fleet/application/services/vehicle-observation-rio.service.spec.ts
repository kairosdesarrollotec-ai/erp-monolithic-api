import { VehicleObservationRioService } from './vehicle-observation-rio.service';

describe('VehicleObservationRioService (ítem 69)', () => {
  const base = {
    organizationId: 'org-1',
    operatingCompanyId: 'co-1',
    branchId: 'br-1',
    vehicleId: 'veh-1',
    sourceFormatType: 'RECEPCION_DEVOLUCION',
    sourceRecordId: 'ret-1',
    performedBy: 'uid-1',
    performedAt: new Date('2026-12-17T15:00:00Z'),
  };

  function build(existing: unknown = null) {
    const tx = {
      vehicleOperationalRecord: {
        findFirst: jest.fn().mockResolvedValue(existing),
        create: jest.fn().mockResolvedValue({ id: 'rio-1' }),
      },
    } as any;
    return { tx, service: new VehicleObservationRioService() };
  }

  it('crea un RIO pendiente por clasificar cuando hay texto', async () => {
    const { tx, service } = build();
    const result = await service.register(tx, { ...base, observation: '  Rayón en puerta izquierda ' });
    expect(result.created).toBe(true);
    const data = tx.vehicleOperationalRecord.create.mock.calls[0][0].data;
    expect(data.formatType).toBe('FORMATO_05_RIO');
    expect(data.observations).toBe('Rayón en puerta izquierda');
    expect(data.observationStatus).toBe('PENDIENTE');
    expect(data.severityGrade).toBe('PENDIENTE_CLASIFICAR');
    expect(data.sourceFormatType).toBe('RECEPCION_DEVOLUCION');
    expect(data.sourceRecordId).toBe('ret-1');
  });

  it('no crea nada si la observación está vacía o en blanco (todo bien)', async () => {
    const { tx, service } = build();
    expect((await service.register(tx, { ...base, observation: '   ' })).created).toBe(false);
    expect((await service.register(tx, { ...base, observation: null })).created).toBe(false);
    expect((await service.register(tx, { ...base, observation: undefined })).created).toBe(false);
    expect(tx.vehicleOperationalRecord.create).not.toHaveBeenCalled();
  });

  it('es idempotente: si ya existe el RIO del mismo origen y registro, no lo duplica', async () => {
    const { tx, service } = build({ id: 'rio-existente' });
    const result = await service.register(tx, { ...base, observation: 'Golpe en parachoques' });
    expect(result.created).toBe(false);
    expect(tx.vehicleOperationalRecord.create).not.toHaveBeenCalled();
  });
});
