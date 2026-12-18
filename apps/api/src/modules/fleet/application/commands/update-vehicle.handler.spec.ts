import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UpdateVehicleHandler } from './update-vehicle.handler';
import { UpdateVehicleCommand } from './update-vehicle.command';
import {
  BRANCH,
  COMPANY,
  ORG,
  buildFleetVehicle,
  buildFleetVehicleRepository,
  buildFleetAccessService,
} from '../../testing/fleet-test-fixtures';

const buildAudit = () =>
  ({ recordFleetEvent: jest.fn().mockResolvedValue(undefined) }) as unknown as jest.Mocked<AuditEventRepositoryPort>;

describe('UpdateVehicleHandler', () => {
  it('actualiza los datos editables de un vehículo existente', async () => {
    const vehicle = buildFleetVehicle();
    const repository = buildFleetVehicleRepository(vehicle);
    const { access, workContext } = buildFleetAccessService('CAMPO');
    const handler = new UpdateVehicleHandler(repository, access, buildAudit());

    const command = new UpdateVehicleCommand(
      'uid-1',
      'veh-1',
      COMPANY,
      BRANCH,
      ' Hyundai ',
      ' Tucson ',
      2023,
      ' Negro ',
      ' SUV ',
      190,
      600,
      7,
      5.2,
      'https://storage.googleapis.com/test-bucket/vehicle-photos/tucson.jpg',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      35,
    );

    const result = await handler.execute(command);

    expect(workContext.authorize).toHaveBeenCalledWith({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
    });
    expect(repository.findById).toHaveBeenCalledWith('veh-1', {
      organizationId: ORG,
      operatingCompanyId: COMPANY,
    });
    expect(repository.update).toHaveBeenCalledWith(
      'veh-1',
      { organizationId: ORG, operatingCompanyId: COMPANY },
      expect.objectContaining({
        branchId: BRANCH,
        brand: 'HYUNDAI',
        model: 'TUCSON',
        year: 2023,
        color: 'NEGRO',
        category: 'SUV',
        dailyRate: 190,
        depositMinimum: 600,
        passengerCapacity: 7,
        fuelPrice: 5.2,
        photoUrl: 'https://storage.googleapis.com/test-bucket/vehicle-photos/tucson.jpg',
        fuelPenaltyPerLine: 35,
      }),
    );
    expect(result.brand).toBe('HYUNDAI');
  });

  it('B7: audita VEHICLE_UPDATED con actor y diff de campos cambiados', async () => {
    const vehicle = buildFleetVehicle();
    const repository = buildFleetVehicleRepository(vehicle);
    const { access } = buildFleetAccessService('CAMPO');
    const audit = buildAudit();
    const handler = new UpdateVehicleHandler(repository, access, audit);

    await handler.execute(
      new UpdateVehicleCommand(
        'uid-1', 'veh-1', COMPANY, BRANCH, 'Hyundai', 'Tucson', 2023, 'Negro', 'SUV', 190, 600, 7, 5.2, null as never,
        undefined, undefined, undefined, undefined, undefined, undefined, 35,
      ),
    );

    expect(audit.recordFleetEvent).toHaveBeenCalledTimes(1);
    const call = audit.recordFleetEvent.mock.calls[0][0];
    expect(call).toMatchObject({ organizationId: ORG, actorUserId: 'uid-1', vehicleId: 'veh-1', action: 'VEHICLE_UPDATED' });
    expect(call.changes).toHaveProperty('brand', { from: vehicle.brand, to: 'HYUNDAI' });
  });

  it('C6: audita cambios en rate_normal, rate_plus, rate_libre, fuel_penalty_per_line y suitable_for_trocha con quién, cuándo y diff', async () => {
    const vehicle = buildFleetVehicle({
      rateNormal: 250,
      ratePlus: 280,
      rateLibre: 400,
      fuelPenaltyPerLine: 50,
      suitableForTrocha: false,
    });
    const repository = buildFleetVehicleRepository(vehicle);
    const { access } = buildFleetAccessService('CAMPO');
    const audit = buildAudit();
    const handler = new UpdateVehicleHandler(repository, access, audit);

    await handler.execute(
      new UpdateVehicleCommand(
        'uid-admin',
        'veh-1',
        COMPANY,
        BRANCH,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        true, // suitableForTrocha
        270,  // rateNormal
        300,  // ratePlus
        450,  // rateLibre
        60,   // fuelPenaltyPerLine
      ),
    );

    expect(audit.recordFleetEvent).toHaveBeenCalledTimes(1);
    const call = audit.recordFleetEvent.mock.calls[0][0];
    expect(call).toMatchObject({
      organizationId: ORG,
      actorUserId: 'uid-admin',
      vehicleId: 'veh-1',
      action: 'VEHICLE_UPDATED',
    });
    expect(call.changes).toEqual(
      expect.objectContaining({
        suitableForTrocha: { from: false, to: true },
        rateNormal: { from: 250, to: 270 },
        ratePlus: { from: 280, to: 300 },
        rateLibre: { from: 400, to: 450 },
        fuelPenaltyPerLine: { from: 50, to: 60 },
      }),
    );
  });

  it('B7: no audita si el vehiculo no existe', async () => {
    const repository = buildFleetVehicleRepository(null);
    const { access } = buildFleetAccessService('CAMPO');
    const audit = buildAudit();
    const handler = new UpdateVehicleHandler(repository, access, audit);

    await expect(
      handler.execute(
        new UpdateVehicleCommand(
          'uid-1', 'veh-x', COMPANY, BRANCH, 'A', 'B', 2020, 'N', 'SUV', 100, 100, 5, 4, undefined as never,
          undefined, undefined, undefined, undefined, undefined, undefined, 35,
        ),
      ),
    ).rejects.toThrow(NotFoundException);
    expect(audit.recordFleetEvent).not.toHaveBeenCalled();
  });

  it('lanza NotFoundException si el vehículo no existe en la empresa', async () => {
    const repository = buildFleetVehicleRepository(null);
    const { access } = buildFleetAccessService('CAMPO');
    const handler = new UpdateVehicleHandler(repository, access, buildAudit());

    const command = new UpdateVehicleCommand(
      'uid-1',
      'inexistente',
      COMPANY,
      BRANCH,
      'Nissan',
      'Frontier',
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, 35,
    );

    await expect(handler.execute(command)).rejects.toThrow(NotFoundException);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('conserva brand y model existentes cuando no se proporcionan en el comando', async () => {
    const vehicle = buildFleetVehicle({ brand: 'Toyota', model: 'Hilux' });
    const repository = buildFleetVehicleRepository(vehicle);
    const { access } = buildFleetAccessService('CAMPO');
    const handler = new UpdateVehicleHandler(repository, access, buildAudit());

    const command = new UpdateVehicleCommand(
      'uid-1',
      'veh-1',
      COMPANY,
      BRANCH,
      undefined,
      undefined,
      2022,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, 35,
    );

    await handler.execute(command);

    expect(repository.update).toHaveBeenCalledWith(
      'veh-1',
      { organizationId: ORG, operatingCompanyId: COMPANY },
      expect.objectContaining({ brand: 'TOYOTA', model: 'HILUX', year: 2022, fuelPenaltyPerLine: 35 }),
    );
  });

  it('no permite editar la placa: el comando no acepta ese campo', async () => {
    const vehicle = buildFleetVehicle({ plate: 'ABC-123' });
    const repository = buildFleetVehicleRepository(vehicle);
    const { access } = buildFleetAccessService('CAMPO');
    const handler = new UpdateVehicleHandler(repository, access, buildAudit());

    const command = new UpdateVehicleCommand(
      'uid-1', 'veh-1', COMPANY, BRANCH, 'Toyota', 'Hilux',
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, 35,
    );

    const result = await handler.execute(command);

    expect(result.plate).toBe('ABC-123');
  });

  describe('DEC-FLT-CAP-001: capacidad de pasajeros al editar', () => {
    it('edita un vehiculo con capacidad NULL sin enviarla (no se bloquea la edicion)', async () => {
      const vehicle = buildFleetVehicle({ passengerCapacity: null });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await handler.execute(
        new UpdateVehicleCommand(
          'uid-1', 'veh-1', COMPANY, BRANCH, 'Toyota', 'Hilux', 2022,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, undefined, 35,
        ),
      );

      expect(repository.update).toHaveBeenCalledWith(
        'veh-1',
        { organizationId: ORG, operatingCompanyId: COMPANY },
        expect.objectContaining({ passengerCapacity: undefined }),
      );
    });

    it('permite completar la capacidad de un vehiculo que no la tenia', async () => {
      const vehicle = buildFleetVehicle({ passengerCapacity: null });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await handler.execute(
        new UpdateVehicleCommand(
          'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 7,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35,
        ),
      );

      expect(repository.update).toHaveBeenCalledWith(
        'veh-1',
        { organizationId: ORG, operatingCompanyId: COMPANY },
        expect.objectContaining({ passengerCapacity: 7 }),
      );
    });

    it('rechaza con 400 PASSENGER_CAPACITY_REQUIRED si se envia la capacidad vacia (null) de forma explicita', async () => {
      const repository = buildFleetVehicleRepository(buildFleetVehicle({ passengerCapacity: 5 }));
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await expect(
        handler.execute(
          new UpdateVehicleCommand(
            'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, null,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35,
          ),
        ),
      ).rejects.toMatchObject({ code: 'PASSENGER_CAPACITY_REQUIRED', httpStatus: 400 });
      expect(repository.update).not.toHaveBeenCalled();
    });

    it.each([[0], [-3], [61], [2.5]])('rechaza con 400 PASSENGER_CAPACITY_REQUIRED si la capacidad es %s', async (cap) => {
      const repository = buildFleetVehicleRepository(buildFleetVehicle({ passengerCapacity: 5 }));
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await expect(
        handler.execute(
          new UpdateVehicleCommand(
            'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, cap,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35,
          ),
        ),
      ).rejects.toMatchObject({ code: 'PASSENGER_CAPACITY_REQUIRED', httpStatus: 400 });
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe('DEC-FLT-FUEL-001: precio por línea de combustible obligatorio al editar (07-nov-2026)', () => {
    it.each([[undefined], [null], [0], [-10], [NaN]])('rechaza con 422 FUEL_PENALTY_PER_LINE_REQUIRED si fuelPenaltyPerLine es %s', async (val) => {
      const vehicle = buildFleetVehicle();
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await expect(
        handler.execute(
          new UpdateVehicleCommand(
            'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, val as any,
          ),
        ),
      ).rejects.toMatchObject({ code: 'FUEL_PENALTY_PER_LINE_REQUIRED', httpStatus: 422 });
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe('2026-12-04: edición de fuelMaxLines con validación de lecturas RNC y auditoría', () => {
    it('rechaza con 409 FUEL_MAX_LINES_CONFLICT si existen lecturas RNC mayores al nuevo máximo', async () => {
      const vehicle = buildFleetVehicle({ fuelMaxLines: 16 });
      const repository = buildFleetVehicleRepository(vehicle);
      repository.findMaxRecordedRncFuelLines!.mockResolvedValue(14);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await expect(
        handler.execute(
          new UpdateVehicleCommand(
            'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35, 12,
          ),
        ),
      ).rejects.toMatchObject({
        code: 'FUEL_MAX_LINES_CONFLICT',
        httpStatus: 409,
        detail: expect.stringContaining('14'),
      });
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('permite editar fuelMaxLines si ninguna lectura RNC queda fuera de rango y audita el diff', async () => {
      const vehicle = buildFleetVehicle({ fuelMaxLines: 16 });
      const repository = buildFleetVehicleRepository(vehicle);
      repository.findMaxRecordedRncFuelLines!.mockResolvedValue(10);
      const { access } = buildFleetAccessService('CAMPO');
      const audit = buildAudit();
      const handler = new UpdateVehicleHandler(repository, access, audit);

      const updated = await handler.execute(
        new UpdateVehicleCommand(
          'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35, 12,
        ),
      );

      expect(updated.fuelMaxLines).toBe(12);
      expect(audit.recordFleetEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'VEHICLE_UPDATED',
          changes: expect.objectContaining({ fuelMaxLines: { from: 16, to: 12 } }),
        }),
      );
    });

    it.each([[null], [0], [-1], [65], [8.5]])('rechaza con 422 FUEL_MAX_LINES_REQUIRED si fuelMaxLines enviado es %s', async (val) => {
      const vehicle = buildFleetVehicle({ fuelMaxLines: 16 });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      await expect(
        handler.execute(
          new UpdateVehicleCommand(
            'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35, val as any,
          ),
        ),
      ).rejects.toMatchObject({ code: 'FUEL_MAX_LINES_REQUIRED', httpStatus: 422 });
    });
  });

  describe('O-35: URL de foto en auditoría VEHICLE_UPDATED limpia sin query params de firma', () => {
    it('elimina tokens y query params firmados de photoUrl en el diff de cambios', async () => {
      const vehicle = buildFleetVehicle({
        photoUrl: 'https://storage.googleapis.com/test-bucket/vehicle-photos/foto.jpg?GoogleAccessId=service@account.iam&Expires=1700000000&Signature=abc123',
      });
      const repository = buildFleetVehicleRepository(vehicle);
      repository.update.mockResolvedValue({
        ...vehicle,
        photoUrl: 'https://storage.googleapis.com/test-bucket/vehicle-photos/foto-nueva.jpg?GoogleAccessId=service@account.iam&Expires=1700000000&Signature=def456',
      });
      const { access } = buildFleetAccessService('CAMPO');
      const audit = buildAudit();
      const handler = new UpdateVehicleHandler(repository, access, audit);

      await handler.execute(
        new UpdateVehicleCommand(
          'uid-1', 'veh-1', COMPANY, BRANCH, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, 'https://storage.googleapis.com/test-bucket/vehicle-photos/foto-nueva.jpg?GoogleAccessId=service@account.iam&Expires=1700000000&Signature=def456',
          undefined, undefined, undefined, undefined, undefined, undefined, 35,
        ),
      );

      expect(audit.recordFleetEvent).toHaveBeenCalledTimes(1);
      const call = audit.recordFleetEvent.mock.calls[0][0];
      expect(call.changes.photoUrl).toEqual({
        from: 'https://storage.googleapis.com/test-bucket/vehicle-photos/foto.jpg',
        to: 'https://storage.googleapis.com/test-bucket/vehicle-photos/foto-nueva.jpg',
      });
    });
  });

  describe('18-dic-2026: transmisión del vehículo', () => {
    const cmd = (transmission?: 'MANUAL' | 'AUTOMATIC') =>
      new UpdateVehicleCommand(
        'uid-1', 'veh-1', COMPANY, BRANCH, 'Hyundai', 'Tucson', 2023, 'Negro', 'SUV', 190, 600, 7, 5.2, null as never,
        undefined, undefined, undefined, undefined, undefined, undefined, 35,
        undefined, undefined, undefined, undefined, transmission,
      );

    it('completa la transmisión de un vehículo anterior (null) con el permiso de escritura normal y audita el diff', async () => {
      const vehicle = buildFleetVehicle({ transmission: null });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService('CAMPO');
      const audit = buildAudit();
      const handler = new UpdateVehicleHandler(repository, access, audit);

      const result = await handler.execute(cmd('AUTOMATIC'));

      expect(repository.update).toHaveBeenCalledWith('veh-1', expect.anything(), expect.objectContaining({ transmission: 'AUTOMATIC' }));
      expect(result.transmission).toBe('AUTOMATIC');
      const call = audit.recordFleetEvent.mock.calls[0][0];
      expect(call.changes).toHaveProperty('transmission', { from: null, to: 'AUTOMATIC' });
    });

    it('si no se envía transmission no cambia el valor ni aparece en el diff de auditoría', async () => {
      const vehicle = buildFleetVehicle({ transmission: 'MANUAL' });
      const repository = buildFleetVehicleRepository(vehicle);
      const { access } = buildFleetAccessService('CAMPO');
      const audit = buildAudit();
      const handler = new UpdateVehicleHandler(repository, access, audit);

      const result = await handler.execute(cmd(undefined));

      expect(result.transmission).toBe('MANUAL');
      expect(audit.recordFleetEvent.mock.calls[0][0].changes).not.toHaveProperty('transmission');
    });

    it('rechaza con 400 VEHICLE_TRANSMISSION_INVALID un valor fuera del enum, sin actualizar', async () => {
      const repository = buildFleetVehicleRepository(buildFleetVehicle());
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new UpdateVehicleHandler(repository, access, buildAudit());

      const error = await handler.execute(cmd('CVT' as never)).catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(expect.objectContaining({ code: 'VEHICLE_TRANSMISSION_INVALID' }));
      expect(repository.update).not.toHaveBeenCalled();
    });
  });
});
