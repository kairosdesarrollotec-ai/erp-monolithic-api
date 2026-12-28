import { FIVI_KIT_KEYS, FIVI_NUMERIC_FIELDS, FIVI_YES_NO_QUESTION_KEYS } from '../../domain/fivi-structure';
import { RecordVehicleOperationalFormatHandler } from './record-vehicle-operational-format.handler';
import { RecordVehicleOperationalFormatCommand } from './record-vehicle-operational-format.command';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BRANCH, COMPANY, ORG, buildFleetAccessService } from '../../testing/fleet-test-fixtures';

describe('RecordVehicleOperationalFormatHandler (R5)', () => {
  const clock = { now: () => new Date('2026-10-23T10:00:00Z') };

  it('rejects invalid format type', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {} as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_INVALIDO' as any,
        performedBy: 'Juan Mecánico',
        data: {},
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws NotFoundException if vehicle does not exist in company', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    } as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-not-found',
        formatType: 'FORMATO_01_FIVI',
        performedBy: 'Juan Mecánico',
        data: { fiv_puertas: 'B' },
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('records operational format and completes pending reminders for the vehicle', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const createdRecord = {
      id: 'rec-123',
      vehicleId: 'veh-1',
      formatType: 'FORMATO_01_FIVI',
      processType: 'FLEET_ROUTINE',
      processId: null,
      odometerKm: 35000,
      fuelLevelLines: 8,
      data: { fiv_carroceria: 'B', fcke_extintor: 'B', odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
      observations: 'Todo operativo',
      performedBy: 'Juan Mecánico',
      performedAt: new Date('2026-10-23T10:00:00Z'),
      createdAt: new Date('2026-10-23T10:00:00Z'),
    };

    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockResolvedValue(createdRecord),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({ id: 'rem-next' }),
      },
    };

    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123' }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    const result = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_01_FIVI',
      processType: 'FLEET_ROUTINE',
      odometerKm: 35000,
      fuelLevelLines: 8,
      data: { fiv_carroceria: 'B', fcke_extintor: 'B', odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
      observations: 'Todo operativo',
      performedBy: 'Juan Mecánico',
    });

    expect(result.id).toBe('rec-123');
    expect(result.formatType).toBe('FORMATO_01_FIVI');
    expect(txMock.vehicleFormatReminder.updateMany).toHaveBeenCalledWith({
      where: {
        vehicleId: 'veh-1',
        formatType: 'FORMATO_01_FIVI',
        status: { in: ['PENDING', 'OVERDUE'] },
      },
      data: {
        status: 'COMPLETED',
        completedRecordId: 'rec-123',
        completedAt: clock.now(),
      },
    });
  });

  it('throws ForbiddenException when role does not have REGISTER_VEHICLE_OPERATIONAL_FORMAT', async () => {
    const { access } = buildFleetAccessService('AUDITORIA');
    const prisma = {} as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_01_FIVI',
        performedBy: 'Auditor',
        data: {},
      }),
    ).rejects.toThrow();
  });

  it('records FORMATO_02_FIV, FORMATO_08_FCKE and FORMATO_06_RNC linked to rental delivery or return (C2)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `rec-${data.formatType}`, ...data, createdAt: new Date() })),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', fuelMaxLines: 16 }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    // FIV en entrega
    const fiv = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_02_FIV',
      processType: 'RENTAL',
      processId: 'rent-100',
      odometerKm: 45000,
      fuelLevelLines: 16,
      data: { fiv_puertas_capo_cajuela: 'B' },
      performedBy: 'Carlos Operador',
    });
    expect(fiv.formatType).toBe('FORMATO_02_FIV');
    expect(fiv.processType).toBe('RENTAL');
    expect(fiv.processId).toBe('rent-100');

    // FCKE en devolucion
    const fcke = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_08_FCKE',
      processType: 'RETURN',
      processId: 'ret-200',
      data: { fcke_extintor: 'B', fcke_gata_botella: 'B' },
      performedBy: 'Carlos Operador',
    });
    expect(fcke.formatType).toBe('FORMATO_08_FCKE');
    expect(fcke.processType).toBe('RETURN');
    expect(fcke.processId).toBe('ret-200');

    // RNC en entrega
    const rnc = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_06_RNC',
      processType: 'RENTAL',
      processId: 'rent-100',
      odometerKm: 45000,
      fuelLevelLines: 16,
      data: {
        sugerencia: 'Tanque lleno verificado',
        fuelPhotoUrl: 'https://storage.googleapis.com/test-bucket/fuel.jpg',
        odometerPhotoUrl: 'https://storage.googleapis.com/test-bucket/odometer.jpg',
      },
      performedBy: 'Carlos Operador',
    });
    expect(rnc.formatType).toBe('FORMATO_06_RNC');
    expect(rnc.fuelLevelLines).toBe(16);
  });

  it('rejects FORMATO_06_RNC without fuel or odometer photos (T7)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `rec-${data.formatType}`, ...data, createdAt: new Date() })),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', fuelMaxLines: 16 }),
      },
      rentalEvidence: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_06_RNC',
        processType: 'RENTAL',
        processId: 'rent-100',
        odometerKm: 45000,
        fuelLevelLines: 16,
        data: { sugerencia: 'Sin fotos' },
        performedBy: 'Carlos Operador',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'FUEL_AND_ODOMETER_PHOTOS_REQUIRED',
        missingZones: ['FUEL_LEVEL', 'ODOMETER'],
      },
    });
  });

  it('API-1 / A2: RNC en proceso RETURN informa missingZones parciales y acepta fotos FUEL_LEVEL y ODOMETER de return_evidence', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `rec-${data.formatType}`, ...data, createdAt: new Date() })),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', fuelMaxLines: 16 }),
      },
      returnEvidence: {
        findMany: jest.fn().mockResolvedValue([{ zone: 'FUEL_LEVEL' }]),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    // Falta solo ODOMETER
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_06_RNC',
        processType: 'RETURN',
        processId: 'ret-100',
        odometerKm: 45120,
        fuelLevelLines: 8,
        data: {},
        performedBy: 'Carlos Operador',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'FUEL_AND_ODOMETER_PHOTOS_REQUIRED',
        missingZones: ['ODOMETER'],
      },
    });

    // Con ambas fotos en return_evidence, RNC pasa
    prisma.returnEvidence.findMany.mockResolvedValue([{ zone: 'FUEL_LEVEL' }, { zone: 'ODOMETER' }]);
    const saved = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_06_RNC',
      processType: 'RETURN',
      processId: 'ret-100',
      odometerKm: 45120,
      fuelLevelLines: 8,
      data: {},
      performedBy: 'Carlos Operador',
    });
    expect(saved.formatType).toBe('FORMATO_06_RNC');
    expect(saved.processType).toBe('RETURN');
  });

  it('2026-12-04: rechaza RNC con 422 FUEL_MAX_LINES_REQUIRED si el vehículo legado tiene fuelMaxLines = null (no asume 16)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-legacy', plate: 'QAL-001', fuelMaxLines: null }),
      },
    } as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-legacy',
        formatType: 'FORMATO_06_RNC',
        processType: 'RENTAL',
        processId: 'rent-1',
        odometerKm: 10000,
        fuelLevelLines: 8,
        data: {
          fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg',
          odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg',
        },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({
      code: 'FUEL_MAX_LINES_REQUIRED',
      httpStatus: 422,
      detail: expect.stringContaining('Flota'),
    });
  });

  it('2026-12-04: vehículo con máximo 8 y RNC de 9 líneas (entrega o devolución / data.rnc_nivel_combustible_lineas) -> 422 FUEL_LINES_OUT_OF_RANGE con el máximo en detail', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-8', plate: 'QAB-008', fuelMaxLines: 8 }),
      },
    } as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-8',
        formatType: 'FORMATO_06_RNC',
        processType: 'RENTAL',
        processId: 'rent-1',
        odometerKm: 20000,
        fuelLevelLines: 9,
        data: {
          rnc_nivel_combustible_lineas: 9,
          fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg',
          odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg',
        },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({
      code: 'FUEL_LINES_OUT_OF_RANGE',
      httpStatus: 422,
      detail: expect.stringContaining('8'),
      extra: expect.objectContaining({ fuelMaxLines: 8, fuelLevelLines: 9, retryable: false }),
    });

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-8',
        formatType: 'FORMATO_06_RNC',
        processType: 'RETURN',
        processId: 'ret-1',
        odometerKm: 20500,
        data: {
          rnc_nivel_combustible_lineas: 9,
          fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg',
          odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg',
        },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({
      code: 'FUEL_LINES_OUT_OF_RANGE',
      httpStatus: 422,
      detail: expect.stringContaining('8'),
    });
  });

  it('2026-12-04 (DECIDIDO): RNC de devolución con kilometraje menor al de entrega -> 422 RETURN_ODOMETER_BELOW_DELIVERY con ambos valores en detail', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-12', plate: 'QAC-012', fuelMaxLines: 12 }),
      },
      rentalReturn: {
        findFirst: jest.fn().mockResolvedValue({ rentalId: 'rent-50' }),
      },
      vehicleOperationalRecord: {
        findFirst: jest.fn().mockResolvedValue({ odometerKm: 45800 }),
      },
    } as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-12',
        formatType: 'FORMATO_06_RNC',
        processType: 'RETURN',
        processId: 'ret-50',
        odometerKm: 45200,
        fuelLevelLines: 6,
        data: {
          fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg',
          odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg',
        },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({
      code: 'RETURN_ODOMETER_BELOW_DELIVERY',
      httpStatus: 422,
      detail: expect.stringMatching(/45200.*45800/),
      extra: expect.objectContaining({ returnOdometerKm: 45200, deliveryOdometerKm: 45800, retryable: false }),
    });
  });

  it('records FORMATO_02_FIV with zone observations and FORMATO_08_FCKE with item observations (T5)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `rec-${data.formatType}`, ...data, createdAt: new Date() })),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123' }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    // FIV con observaciones por zona
    const fiv = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_02_FIV',
      processType: 'RENTAL',
      processId: 'rent-100',
      data: {
        fiv_puertas_capo_cajuela: 'M',
        zoneObservations: {
          EXTERIORES: 'Descuadre en capó delantero',
          INTERIOR: 'Mancha en asiento copiloto',
        },
      },
      observations: 'Inspección general con detalles menores',
      performedBy: 'Carlos Operador',
    });
    expect(fiv.formatType).toBe('FORMATO_02_FIV');
    expect(fiv.observations).toBe('Inspección general con detalles menores');
    expect((fiv.data as any).zoneObservations.EXTERIORES).toBe('Descuadre en capó delantero');

    // FCKE con observaciones por implemento
    const fcke = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_08_FCKE',
      processType: 'RENTAL',
      processId: 'rent-100',
      data: {
        fcke_extintor: 'M',
        itemObservations: {
          fcke_extintor: 'Extintor por vencer en 3 días',
        },
      },
      observations: 'Kit casi completo',
      performedBy: 'Carlos Operador',
    });
    expect(fcke.formatType).toBe('FORMATO_08_FCKE');
    expect(fcke.observations).toBe('Kit casi completo');
    expect((fcke.data as any).itemObservations.fcke_extintor).toBe('Extintor por vencer en 3 días');
  });

  it('automatically creates FORMATO_05_RIO with severity PENDIENTE_CLASIFICAR when FIV or FCKE has M items with observations (T6)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const createdRecords: any[] = [];
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => {
          const rec = { id: `rec-${createdRecords.length + 1}-${data.formatType}`, ...data, createdAt: new Date() };
          createdRecords.push(rec);
          return Promise.resolve(rec);
        }),
        findFirst: jest.fn().mockImplementation(({ where }) => {
          return Promise.resolve(
            createdRecords.find((r) =>
              (!where.sourceRecordId || r.sourceRecordId === where.sourceRecordId) &&
              (!where.sourceZone || r.sourceZone === where.sourceZone) &&
              r.formatType === where.formatType
            ) ?? null,
          );
        }),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123' }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    const fiv = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_02_FIV',
      processType: 'RENTAL',
      processId: 'rent-100',
      data: {
        fiv_puertas_capo_cajuela: 'M',
        zoneObservations: {
          EXTERIORES: 'Abolladura en puerta copiloto',
        },
      },
      performedBy: 'Carlos Operador',
    });

    expect(fiv.formatType).toBe('FORMATO_02_FIV');
    const rioRecords = createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO');
    expect(rioRecords.length).toBe(1);
    expect(rioRecords[0].observationStatus).toBe('PENDIENTE');
    expect(rioRecords[0].severityGrade).toBe('PENDIENTE_CLASIFICAR');
    expect(rioRecords[0].sourceFormatType).toBe('FORMATO_02_FIV');
    expect(rioRecords[0].sourceZone).toBe('EXTERIORES');
    expect(rioRecords[0].observations).toContain('Abolladura en puerta copiloto');
  });

  describe('Ítems 69 y 70: RIO automático desde el FIVI y desde la grilla técnica (FITVM / FIVUN)', () => {
    function build() {
      const { access } = buildFleetAccessService('CAMPO');
      const createdRecords: any[] = [];
      const txMock = {
        vehicleOperationalRecord: {
          create: jest.fn().mockImplementation(({ data }) => {
            const rec = { id: `rec-${createdRecords.length + 1}-${data.formatType}`, ...data, createdAt: new Date() };
            createdRecords.push(rec);
            return Promise.resolve(rec);
          }),
          findFirst: jest.fn().mockResolvedValue(null),
        },
        vehicleFormatReminder: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), upsert: jest.fn().mockResolvedValue({ id: 'rem-1' }) },
      };
      const prisma = {
        vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123' }) },
        $transaction: jest.fn((callback) => callback(txMock)),
      } as any;
      return { handler: new RecordVehicleOperationalFormatHandler(access, prisma, clock), createdRecords };
    }
    const base = { firebaseUid: 'uid-1', companyId: COMPANY, branchId: BRANCH, vehicleId: 'veh-1', performedBy: 'Carlos Operador' };

    it('FIVI con «fallasReportar» crea un RIO pendiente con esa descripción', async () => {
      const { handler, createdRecords } = build();
      await handler.execute({
        ...base,
        formatType: 'FORMATO_01_FIVI',
        data: { motorEnciende: 'SI', fallasReportar: 'Luz de freno trasera izquierda no enciende', odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
      });
      const rio = createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO');
      expect(rio).toHaveLength(1);
      expect(rio[0].sourceFormatType).toBe('FORMATO_01_FIVI');
      expect(rio[0].sourceZone).toBe('FALLAS_REPORTADAS');
      expect(rio[0].observationStatus).toBe('PENDIENTE');
      expect(rio[0].observations).toBe('Luz de freno trasera izquierda no enciende');
    });

    it('FIVI con «fallasLista» crea un RIO pendiente por cada falla, una por una', async () => {
      const { handler, createdRecords } = build();
      await handler.execute({
        ...base,
        formatType: 'FORMATO_01_FIVI',
        data: {
          motorEnciende: 'SI',
          fallasLista: ['Luz de freno trasera izquierda no enciende', 'Ruido en la suspensión', 'Kit incompleto: soga'],
          fallasReportar: 'texto unido que no debe duplicar los RIO',
          odometerPhotoUrl: 'https://storage.test/odo.jpg',
          fuelPhotoUrl: 'https://storage.test/fuel.jpg',
        },
      });
      const rio = createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO');
      expect(rio.map((r) => r.observations)).toEqual([
        'Luz de freno trasera izquierda no enciende',
        'Ruido en la suspensión',
        'Kit incompleto: soga',
      ]);
      expect(rio.map((r) => r.sourceZone)).toEqual(['FALLAS_REPORTADAS_1', 'FALLAS_REPORTADAS_2', 'FALLAS_REPORTADAS_3']);
      expect(rio.every((r) => r.observationStatus === 'PENDIENTE')).toBe(true);
    });

    it('FIVI con una falla de «fallasLista» demasiado corta responde 422', async () => {
      const { handler } = build();
      await expect(
        handler.execute({
          ...base,
          formatType: 'FORMATO_01_FIVI',
          data: { fallasLista: ['Ruido en la suspensión', 'Mal'], odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
        }),
      ).rejects.toMatchObject({ response: { code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED', items: ['fallasLista'] } });
    });

    it('FIVI con más de 20 fallas responde 422 FIVI_FAULTS_LIMIT_EXCEEDED', async () => {
      const { handler } = build();
      const fallasLista = Array.from({ length: 21 }, (_, i) => `Falla número ${i + 1}`);
      await expect(
        handler.execute({
          ...base,
          formatType: 'FORMATO_01_FIVI',
          data: { fallasLista, odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
        }),
      ).rejects.toMatchObject({ response: { code: 'FIVI_FAULTS_LIMIT_EXCEEDED' } });
    });

    it('FIVI sin foto de odómetro ni de combustible responde 400 FIVI_PHOTOS_REQUIRED', async () => {
      const { handler } = build();
      await expect(
        handler.execute({ ...base, formatType: 'FORMATO_01_FIVI', data: { motorEnciende: 'SI' } }),
      ).rejects.toMatchObject({ response: { code: 'FIVI_PHOTOS_REQUIRED', missingZones: ['FUEL_LEVEL', 'ODOMETER'] } });
    });

    describe('FIVI estructura (formato nuevo con horaInicioInspeccion)', () => {
      const photos = { odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' };
      const newData = (): Record<string, unknown> => ({
        horaInicioInspeccion: '09:00',
        ...Object.fromEntries(FIVI_KIT_KEYS.map((k) => [k, 'SI'])),
        ...Object.fromEntries(FIVI_YES_NO_QUESTION_KEYS.map((k) => [k, 'NO'])),
        ...Object.fromEntries(FIVI_NUMERIC_FIELDS.map((f) => [f.key, 30])),
        nivelCombustible: 'Medio',
        fraccionTanque: '1/2',
        llavesBasicasNumeros: '1',
        observacionesComponentes: {},
        ...photos,
      });

      it('payload nuevo válido se registra', async () => {
        const { handler } = build();
        await expect(handler.execute({ ...base, formatType: 'FORMATO_01_FIVI', data: newData() })).resolves.toBeDefined();
      });

      it('payload nuevo con kilometraje inválido responde 400 FIVI_INVALID_STRUCTURE con la lista de campos', async () => {
        const { handler } = build();
        await expect(
          handler.execute({ ...base, formatType: 'FORMATO_01_FIVI', data: { ...newData(), kilometrajeActual: 'abc' } }),
        ).rejects.toMatchObject({ response: { code: 'FIVI_INVALID_STRUCTURE', fields: ['kilometrajeActual'] } });
      });

      it('payload antiguo sin horaInicioInspeccion sigue aceptándose', async () => {
        const { handler } = build();
        await expect(
          handler.execute({ ...base, formatType: 'FORMATO_01_FIVI', data: { motorEnciende: 'SI', ...photos } }),
        ).resolves.toBeDefined();
      });
    });

    it('FIVI con solo la foto del odómetro indica que falta la del combustible', async () => {
      const { handler } = build();
      await expect(
        handler.execute({
          ...base,
          formatType: 'FORMATO_01_FIVI',
          data: { odometerPhotoUrl: 'https://storage.test/odo.jpg' },
        }),
      ).rejects.toMatchObject({ response: { code: 'FIVI_PHOTOS_REQUIRED', missingZones: ['FUEL_LEVEL'] } });
    });

    it('FITVM con ítems en M y observación crea un único RIO con los ítems afectados', async () => {
      const { handler, createdRecords } = build();
      await handler.execute({
        ...base,
        formatType: 'FORMATO_03_FITVM',
        data: { inspeccionItems: { frenos: 'M', luces: 'M', llantas: 'B' }, observaciones: 'Frenos y luces por revisar en taller' },
      });
      const rio = createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO');
      expect(rio).toHaveLength(1);
      expect(rio[0].sourceFormatType).toBe('FORMATO_03_FITVM');
      expect(rio[0].sourceZone).toBe('INSPECCION_TECNICA');
      expect(rio[0].data.sourceItem).toBe('frenos, luces');
    });

    it('FIVUN con un ítem en M sin observación responde 422 CHECKLIST_ITEM_OBSERVATION_REQUIRED', async () => {
      const { handler } = build();
      await expect(
        handler.execute({
          ...base,
          formatType: 'FORMATO_04_FIVUN',
          data: { inspeccionItems: { frenos: 'M' }, observaciones: '' },
        }),
      ).rejects.toMatchObject({ response: { code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED' } });
    });

    it('RLV con una observación escrita crea su RIO; vacía (todo bien) no crea nada', async () => {
      const withText = build();
      await withText.handler.execute({
        ...base,
        formatType: 'FORMATO_07_RLV',
        data: { tipoLimpieza: 'COMPLETA' },
        observations: 'Mancha en el asiento trasero que no salió',
      });
      const rio = withText.createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO');
      expect(rio).toHaveLength(1);
      expect(rio[0].sourceFormatType).toBe('FORMATO_07_RLV');
      expect(rio[0].sourceZone).toBe('LIMPIEZA');
      expect(rio[0].observations).toBe('Mancha en el asiento trasero que no salió');

      const empty = build();
      await empty.handler.execute({ ...base, formatType: 'FORMATO_07_RLV', data: { tipoLimpieza: 'COMPLETA' }, observations: '   ' });
      expect(empty.createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO')).toHaveLength(0);
    });

    it('mantenimiento con observación crea su RIO', async () => {
      const { handler, createdRecords } = build();
      await handler.execute({
        ...base,
        formatType: 'FORMATO_09_MANTENIMIENTO',
        data: { motivoIngreso: 'Preventivo' },
        observations: 'Ruido en la suspensión delantera',
      });
      const rio = createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO');
      expect(rio).toHaveLength(1);
      expect(rio[0].sourceZone).toBe('MANTENIMIENTO');
    });

    it('FIVI sin fallas no crea RIO', async () => {
      const { handler, createdRecords } = build();
      await handler.execute({ ...base, formatType: 'FORMATO_01_FIVI', data: { motorEnciende: 'SI', fallasReportar: '', odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' } });
      expect(createdRecords.filter((r) => r.formatType === 'FORMATO_05_RIO')).toHaveLength(0);
    });
  });

  it('API-1 / A5: rechaza con 422 CHECKLIST_ITEM_OBSERVATION_REQUIRED cualquier ítem M sin observación >= 5 chars y propaga observation al RIO', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const createdRecords: any[] = [];
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => {
          const rec = { id: `rec-${createdRecords.length + 1}`, ...data, createdAt: new Date() };
          createdRecords.push(rec);
          return Promise.resolve(rec);
        }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123' }) },
      $transaction: jest.fn((cb) => cb(txMock)),
    } as any;
    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);

    // 1. FIV con ítem M sin observación -> 422
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_02_FIV',
        data: { fiv_faros_luces: 'M' },
        performedBy: 'Operador',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED', items: ['fiv_faros_luces'] },
    });

    // 2. FCKE con observación demasiado corta (< 5 chars) -> 422
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_08_FCKE',
        data: { fcke_extintor: { status: 'M', observation: 'malo' } },
        performedBy: 'Operador',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED', items: ['fcke_extintor'] },
    });
    expect(createdRecords).toHaveLength(0);

    // 3. FCKE con observation >= 5 chars -> guarda y crea RIO con ese texto
    const saved = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_08_FCKE',
      data: { fcke_extintor: { status: 'M', observation: 'Extintor vencido y sin precinto' } },
      performedBy: 'Operador',
    });
    expect((saved.data as any).itemObservations.fcke_extintor).toBe('Extintor vencido y sin precinto');
    const rio = createdRecords.find((r) => r.formatType === 'FORMATO_05_RIO');
    expect(rio?.observations).toBe('Extintor vencido y sin precinto');
  });

  it('creating Formato 01 (FIVI) closes open reminder and schedules next reminder at +2 days Lima 23:59:59.999', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'rec-fivi-1', ...data, createdAt: new Date() })),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({ id: 'rem-next-fivi' }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_01_FIVI',
      performedBy: 'Técnico Campo',
      data: { checklist: 'OK', odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
    });

    expect(txMock.vehicleFormatReminder.updateMany).toHaveBeenCalledWith({
      where: {
        vehicleId: 'veh-1',
        formatType: 'FORMATO_01_FIVI',
        status: { in: ['PENDING', 'OVERDUE'] },
      },
      data: {
        status: 'COMPLETED',
        completedRecordId: 'rec-fivi-1',
        completedAt: clock.now(),
      },
    });

    // 2026-10-23T10:00:00Z es viernes en Lima -> el siguiente día de FIVI es el lunes 2026-10-26 a las 16:00 Lima -> 2026-10-26T21:00:00.000Z
    expect(txMock.vehicleFormatReminder.upsert).toHaveBeenCalledWith({
      where: {
        vehicleId_formatType_dueDate: { vehicleId: 'veh-1', formatType: 'FORMATO_01_FIVI', dueDate: new Date('2026-10-26T21:00:00.000Z') },
      },
      create: {
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_01_FIVI',
        dueDate: new Date('2026-10-26T21:00:00.000Z'),
        status: 'PENDING',
      },
      update: { status: 'PENDING', completedRecordId: null, completedAt: null },
    });
  });

  it('FIVI cuyo siguiente vencimiento ya tiene recordatorio (mismo vehiculo, formato y fecha) no lo duplica: lo reabre como PENDING', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'rec-fivi-2', ...data, createdAt: new Date() })),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(),
        upsert: jest.fn().mockResolvedValue({ id: 'rem-existente' }),
      },
    };
    const prisma = {
      vehicle: { findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }) },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_01_FIVI',
      performedBy: 'Técnico Campo',
      data: { checklist: 'OK', odometerPhotoUrl: 'https://storage.test/odo.jpg', fuelPhotoUrl: 'https://storage.test/fuel.jpg' },
    });

    // Nunca se usa create (que chocaria con uq_vehicle_format_reminders_period y respondería 500).
    expect(txMock.vehicleFormatReminder.create).not.toHaveBeenCalled();
    expect(txMock.vehicleFormatReminder.upsert).toHaveBeenCalledTimes(1);
    const arg = txMock.vehicleFormatReminder.upsert.mock.calls[0][0];
    expect(arg.update).toEqual({ status: 'PENDING', completedRecordId: null, completedAt: null });
    expect(arg.where.vehicleId_formatType_dueDate.dueDate).toEqual(new Date('2026-10-26T21:00:00.000Z'));
  });

  it('creating Formato 03 (FITVM) closes open reminder and schedules next reminder at +30 days Lima 23:59:59.999', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'rec-fitvm-1', ...data, createdAt: new Date() })),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({ id: 'rem-next-fitvm' }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_03_FITVM',
      performedBy: 'Técnico Campo',
      data: { items: 'OK' },
    });

    // 2026-10-23T10:00:00Z -> +30 days = 2026-11-22 23:59:59.999 Lima -> 2026-11-23T04:59:59.999Z
    expect(txMock.vehicleFormatReminder.upsert).toHaveBeenCalledWith({
      where: {
        vehicleId_formatType_dueDate: { vehicleId: 'veh-1', formatType: 'FORMATO_03_FITVM', dueDate: new Date('2026-11-23T04:59:59.999Z') },
      },
      create: {
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_03_FITVM',
        dueDate: new Date('2026-11-23T04:59:59.999Z'),
        status: 'PENDING',
      },
      update: { status: 'PENDING', completedRecordId: null, completedAt: null },
    });
  });

  it('creating Formato 05 (RIO) with observations sets observationStatus to PENDIENTE', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    let capturedCreateData: any = null;
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => {
          capturedCreateData = data;
          return Promise.resolve({ id: 'rec-rio-1', ...data, createdAt: new Date() });
        }),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_05_RIO',
      performedBy: 'Técnico Campo',
      observations: 'Parachoques delantero con rasguño profundo',
      data: { checklist: 'OBS' },
    });

    expect(capturedCreateData.observationStatus).toBe('PENDIENTE');
  });

  it('creating Formato 05 (RIO) without observations leaves observationStatus as null', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    let capturedCreateData: any = null;
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => {
          capturedCreateData = data;
          return Promise.resolve({ id: 'rec-rio-2', ...data, createdAt: new Date() });
        }),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_05_RIO',
      performedBy: 'Técnico Campo',
      observations: '   ',
      data: { checklist: 'OK' },
    });

    expect(capturedCreateData.observationStatus).toBeNull();
  });

  it('creating Formato 05 (RIO) with data.subsanacion = "NO" and data.descripcion sets observationStatus to PENDIENTE', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    let capturedCreateData: any = null;
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => {
          capturedCreateData = data;
          return Promise.resolve({ id: 'rec-rio-3', ...data, createdAt: new Date() });
        }),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_05_RIO',
      performedBy: 'Técnico Campo',
      data: {
        descripcion: 'Parachoques flojo',
        subsanacion: 'NO',
      },
    });

    expect(capturedCreateData.observationStatus).toBe('PENDIENTE');
    expect(capturedCreateData.observations).toBe('Parachoques flojo');
  });

  it('creating Formato 05 (RIO) with data.subsanacion = "SI" ignores subsanacion and sets observationStatus to PENDIENTE', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    let capturedCreateData: any = null;
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockImplementation(({ data }) => {
          capturedCreateData = data;
          return Promise.resolve({ id: 'rec-rio-4', ...data, createdAt: new Date() });
        }),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock);
    await handler.execute({
      firebaseUid: 'uid-admin-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_05_RIO',
      performedBy: 'Gerente Operaciones',
      data: {
        descripcion: 'Foco roto',
        subsanacion: 'SI',
        sugerencia: 'Se reemplazó foco en almacén',
      },
    });

    expect(capturedCreateData.observationStatus).toBe('PENDIENTE');
    expect(capturedCreateData.subsanatedBy).toBeNull();
    expect(capturedCreateData.subsanatedByName).toBeNull();
    expect(capturedCreateData.subsanatedAt).toBeNull();
    expect(capturedCreateData.subsanacionAction).toBeNull();
  });

  it('A9 (Hallazgo 19): reintenta de forma acotada ante contención transitoria Prisma (P2034/P2028) y guarda correctamente', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const createdRecord = {
      id: 'rec-retry-qa',
      vehicleId: 'veh-1',
      formatType: 'FORMATO_02_FIV',
      processType: 'RENTAL',
      processId: 'rent-qa-1',
      odometerKm: 35000,
      fuelLevelLines: null,
      data: { fiv_puertas_capo_cajuela: 'B' },
      observations: null,
      performedBy: 'Operador QA',
      performedAt: new Date('2026-10-23T10:00:00Z'),
      createdAt: new Date('2026-10-23T10:00:00Z'),
    };
    const txMock = {
      vehicleOperationalRecord: {
        create: jest.fn().mockResolvedValue(createdRecord),
      },
      vehicleFormatReminder: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const p2034Error = Object.assign(new Error('Transaction failed due to a write conflict or a deadlock'), { code: 'P2034' });
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest
        .fn()
        .mockRejectedValueOnce(p2034Error)
        .mockImplementationOnce((callback) => callback(txMock)),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock, [0, 0]);
    const res = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      vehicleId: 'veh-1',
      formatType: 'FORMATO_02_FIV',
      processType: 'RENTAL',
      processId: 'rent-qa-1',
      performedBy: 'Operador QA',
      data: { fiv_puertas_capo_cajuela: 'B' },
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(res.id).toBe('rec-retry-qa');
  });

  it('A9 (Hallazgo 19): tras agotar reintentos transitorios devuelve 503 OPERATIONAL_FORMAT_TRANSIENT_ERROR con retryable=true y detalle en español', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const p2028Error = Object.assign(new Error('Transaction API error: Unable to start a transaction'), { code: 'P2028' });
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'ABC-123', branchId: BRANCH }),
      },
      $transaction: jest.fn().mockRejectedValue(p2028Error),
    } as any;

    const handler = new RecordVehicleOperationalFormatHandler(access, prisma, clock, [0, 0]);
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        vehicleId: 'veh-1',
        formatType: 'FORMATO_08_FCKE',
        processType: 'RENTAL',
        processId: 'rent-qa-1',
        performedBy: 'Operador QA',
        data: { fcke_extintor: 'B' },
      }),
    ).rejects.toMatchObject({
      status: 503,
      response: {
        code: 'OPERATIONAL_FORMAT_TRANSIENT_ERROR',
        formatType: 'FORMATO_08_FCKE',
        retryable: true,
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });
});
