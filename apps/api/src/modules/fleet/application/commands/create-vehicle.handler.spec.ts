import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CreateVehicleHandler } from './create-vehicle.handler';
import { CreateVehicleCommand } from './create-vehicle.command';
import { VehiclePlateAlreadyExistsError } from '../../domain/fleet-errors';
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

describe('CreateVehicleHandler', () => {
  it('registra un nuevo vehículo con placa sanitizada y datos completos', async () => {
    const repository = buildFleetVehicleRepository();
    const { access, workContext } = buildFleetAccessService('CAMPO');
    const handler = new CreateVehicleHandler(repository, access, buildAudit());

    const command = new CreateVehicleCommand(
      'uid-1',
      COMPANY,
      BRANCH,
      '  xyz-789  ',
      ' Hyundai ',
      ' Tucson ',
      5,
      2023,
      ' Negro ',
      ' SUV ',
      'AVAILABLE',
      190,
      'https://storage.googleapis.com/test-bucket/vehicle-photos/tucson.jpg',
      undefined,
      500,
      4.5,
      false,
      undefined,
      undefined,
      undefined,
      35,
      16,
    );

    const result = await handler.execute(command);

    expect(workContext.authorize).toHaveBeenCalledWith({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
    });
    expect(repository.findByPlate).toHaveBeenCalledWith('XYZ-789');
    expect(repository.create).toHaveBeenCalledWith({
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      plate: 'XYZ-789',
      brand: 'HYUNDAI',
      model: 'TUCSON',
      year: 2023,
      color: 'NEGRO',
      category: 'SUV',
      status: 'AVAILABLE',
      dailyRate: 190,
      depositMinimum: 500,
      passengerCapacity: 5,
      fuelPrice: 4.5,
      photoUrl: 'https://storage.googleapis.com/test-bucket/vehicle-photos/tucson.jpg',
      suitableForTrocha: false,
      rateNormal: null,
      ratePlus: null,
      seatCount: undefined,
      video360Url: null,
      rateLibre: null,
      fuelPenaltyPerLine: 35,
      fuelMaxLines: 16,
      createdBy: 'uid-1',
    });
    expect(result.plate).toBe('XYZ-789');
  });

  it('B7: audita VEHICLE_CREATED con actor, organizacion y vehiculo', async () => {
    const repository = buildFleetVehicleRepository();
    const { access } = buildFleetAccessService('CAMPO');
    const audit = buildAudit();
    const handler = new CreateVehicleHandler(repository, access, audit);

    const result = await handler.execute(
      new CreateVehicleCommand(
        'uid-1', COMPANY, BRANCH, 'XYZ-789', 'Hyundai', 'Tucson', 5, 2023, 'Negro', 'SUV', 'AVAILABLE', 190,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35, 12,
      ),
    );

    expect(audit.recordFleetEvent).toHaveBeenCalledTimes(1);
    expect(audit.recordFleetEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        actorUserId: 'uid-1',
        vehicleId: result.id,
        action: 'VEHICLE_CREATED',
        changes: expect.objectContaining({ fuelMaxLines: 12 }),
      }),
    );
  });

  it('B7: no audita si la placa ya existe (no hay alta)', async () => {
    const repository = buildFleetVehicleRepository();
    repository.findByPlate.mockResolvedValue(buildFleetVehicle({ plate: 'XYZ-789' }));
    const { access } = buildFleetAccessService('CAMPO');
    const audit = buildAudit();
    const handler = new CreateVehicleHandler(repository, access, audit);

    await expect(
      handler.execute(
        new CreateVehicleCommand(
          'uid-1', COMPANY, BRANCH, 'XYZ-789', 'Hyundai', 'Tucson', 5, 2023, 'Negro', 'SUV', 'AVAILABLE', 190,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35, 16,
        ),
      ),
    ).rejects.toThrow();
    expect(audit.recordFleetEvent).not.toHaveBeenCalled();
  });

  it('lanza VehiclePlateAlreadyExistsError si la placa ya existe', async () => {
    const existing = buildFleetVehicle({ plate: 'XYZ-789' });
    const repository = buildFleetVehicleRepository();
    repository.findByPlate.mockResolvedValue(existing);

    const { access } = buildFleetAccessService('CAMPO');
    const handler = new CreateVehicleHandler(repository, access, buildAudit());

    const command = new CreateVehicleCommand(
      'uid-1',
      COMPANY,
      BRANCH,
      'xyz-789',
      'Nissan',
      'Frontier',
      5,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, 35, 16,
    );

    await expect(handler.execute(command)).rejects.toThrow(VehiclePlateAlreadyExistsError);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rechaza con ForbiddenException si el rol no puede escribir flota', async () => {
    const repository = buildFleetVehicleRepository(null);
    const { access } = buildFleetAccessService('FRONT_OFFICE');
    const handler = new CreateVehicleHandler(repository, access, buildAudit());

    const command = new CreateVehicleCommand(
      'uid-1', COMPANY, BRANCH, 'AAA-000', 'Kia', 'Sportage', 5,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, 35,
    );

    await expect(handler.execute(command)).rejects.toThrow(ForbiddenException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rechaza con ForbiddenException si assignedBranchId es de otra sede y el rol no es privilegiado', async () => {
    const repository = buildFleetVehicleRepository(null);
    repository.findByPlate.mockResolvedValue(null);
    const { access } = buildFleetAccessService('CAMPO');
    const handler = new CreateVehicleHandler(repository, access, buildAudit());

    const command = new CreateVehicleCommand(
      'uid-1', COMPANY, BRANCH, 'BBB-111', 'Nissan', 'Frontier', 5,
      undefined, undefined, undefined, undefined, undefined, undefined, 'branch-other',
      undefined, undefined, undefined, undefined, undefined, undefined, 35,
    );

    await expect(handler.execute(command)).rejects.toThrow(ForbiddenException);
    expect(repository.create).not.toHaveBeenCalled();
  });
  describe('DEC-FLT-CAP-001: capacidad de pasajeros obligatoria al registrar (G-05)', () => {
    it.each([[undefined], [null], [0], [-1], [61]])('rechaza con 400 PASSENGER_CAPACITY_REQUIRED si la capacidad es %s', async (cap) => {
      const repository = buildFleetVehicleRepository(null);
      repository.findByPlate.mockResolvedValue(null);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      const command = new CreateVehicleCommand(
        'uid-1', COMPANY, BRANCH, 'CCC-222', 'Kia', 'Rio', cap,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, 35,
      );

      await expect(handler.execute(command)).rejects.toMatchObject({
        code: 'PASSENGER_CAPACITY_REQUIRED',
        httpStatus: 400,
      });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('permite registrar sin garantia ni precio de combustible (siguen opcionales)', async () => {
      const repository = buildFleetVehicleRepository(null);
      repository.findByPlate.mockResolvedValue(null);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      await handler.execute(
        new CreateVehicleCommand(
          'uid-1', COMPANY, BRANCH, 'DDD-333', 'Kia', 'Rio', 5,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, undefined, 35, 16,
        ),
      );

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ passengerCapacity: 5, depositMinimum: null, fuelPrice: null, fuelPenaltyPerLine: 35, fuelMaxLines: 16 }),
      );
    });

    it('registra vehiculo con tarifas de 3 planes (Normal, Plus, Libre), trocha y multa combustible', async () => {
      const repository = buildFleetVehicleRepository(null);
      repository.findByPlate.mockResolvedValue(null);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      await handler.execute(
        new CreateVehicleCommand(
          'uid-1',
          COMPANY,
          BRANCH,
          'TRO-123',
          'Toyota',
          'Hilux',
          5,
          2024,
          'Blanco',
          'PICKUP',
          'AVAILABLE',
          250,
          undefined,
          undefined,
          500,
          50,
          true,
          250,
          280,
          400,
          50,
          12,
        ),
      );

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          plate: 'TRO-123',
          suitableForTrocha: true,
          rateNormal: 250,
          ratePlus: 280,
          rateLibre: 400,
          fuelPenaltyPerLine: 50,
          fuelMaxLines: 12,
        }),
      );
    });
  });

  describe('DEC-FLT-FUEL-001: precio por línea de combustible obligatorio al registrar (07-nov-2026)', () => {
    it.each([[undefined], [null], [0], [-5], [NaN]])('rechaza con 422 FUEL_PENALTY_PER_LINE_REQUIRED si fuelPenaltyPerLine es %s', async (penalty) => {
      const repository = buildFleetVehicleRepository(null);
      repository.findByPlate.mockResolvedValue(null);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      const command = new CreateVehicleCommand(
        'uid-1', COMPANY, BRANCH, 'CCC-222', 'Kia', 'Rio', 5,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, penalty as any, 16,
      );

      await expect(handler.execute(command)).rejects.toMatchObject({
        code: 'FUEL_PENALTY_PER_LINE_REQUIRED',
        httpStatus: 422,
      });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('permite registrar con fuelPenaltyPerLine > 0', async () => {
      const repository = buildFleetVehicleRepository(null);
      repository.findByPlate.mockResolvedValue(null);
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      await handler.execute(
        new CreateVehicleCommand(
          'uid-1', COMPANY, BRANCH, 'DDD-333', 'Kia', 'Rio', 5,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, undefined, 42.5, 8,
        ),
      );

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ passengerCapacity: 5, fuelPenaltyPerLine: 42.5, fuelMaxLines: 8 }),
      );
    });
  });

  describe('2026-12-04: fuelMaxLines obligatorio al registrar (entero 1..64)', () => {
    it.each([[undefined], [null], [0], [-4], [65], [12.5], [NaN]])(
      'rechaza con 422 FUEL_MAX_LINES_REQUIRED si fuelMaxLines es %s',
      async (maxLines) => {
        const repository = buildFleetVehicleRepository(null);
        repository.findByPlate.mockResolvedValue(null);
        const { access } = buildFleetAccessService('CAMPO');
        const handler = new CreateVehicleHandler(repository, access, buildAudit());

        const command = new CreateVehicleCommand(
          'uid-1', COMPANY, BRANCH, 'QAF-100', 'Toyota', 'Yaris', 5,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, undefined, 35, maxLines as any,
        );

        await expect(handler.execute(command)).rejects.toMatchObject({
          code: 'FUEL_MAX_LINES_REQUIRED',
          httpStatus: 422,
          extra: { retryable: false },
        });
        expect(repository.create).not.toHaveBeenCalled();
      },
    );
  });

  describe('18-dic-2026: transmisión del vehículo', () => {
    const cmd = (transmission?: 'MANUAL' | 'AUTOMATIC') =>
      new CreateVehicleCommand(
        'uid-1', COMPANY, BRANCH, 'XYZ-789', 'Hyundai', 'Tucson', 5, 2023, 'Negro', 'SUV', 'AVAILABLE', 190,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 35, 12,
        undefined, undefined, undefined, transmission,
      );

    it('guarda la transmisión informada y la deja en la auditoría VEHICLE_CREATED', async () => {
      const repository = buildFleetVehicleRepository();
      const { access } = buildFleetAccessService('CAMPO');
      const audit = buildAudit();
      const handler = new CreateVehicleHandler(repository, access, audit);

      const result = await handler.execute(cmd('AUTOMATIC'));

      expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ transmission: 'AUTOMATIC' }));
      expect(result.transmission).toBe('AUTOMATIC');
      expect(audit.recordFleetEvent).toHaveBeenCalledWith(
        expect.objectContaining({ changes: expect.objectContaining({ transmission: 'AUTOMATIC' }) }),
      );
    });

    it('sin transmisión el alta sigue funcionando (retrocompatible) y queda en null', async () => {
      const repository = buildFleetVehicleRepository();
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      const result = await handler.execute(cmd(undefined));

      expect(result.transmission).toBeNull();
    });

    it('rechaza con 400 VEHICLE_TRANSMISSION_INVALID un valor fuera del enum, sin crear', async () => {
      const repository = buildFleetVehicleRepository();
      const { access } = buildFleetAccessService('CAMPO');
      const handler = new CreateVehicleHandler(repository, access, buildAudit());

      const error = await handler.execute(cmd('CVT' as never)).catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(expect.objectContaining({ code: 'VEHICLE_TRANSMISSION_INVALID' }));
      expect(repository.create).not.toHaveBeenCalled();
    });
  });
});
