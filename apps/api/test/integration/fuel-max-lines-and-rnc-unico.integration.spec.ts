import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { SystemClock } from '../../src/common/application/ports/clock.port';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { FleetAccessService } from '../../src/modules/fleet/application/services/fleet-access.service';
import { PrismaFleetVehicleRepository } from '../../src/modules/fleet/infrastructure/persistence/prisma-fleet-vehicle.repository';
import { CreateVehicleHandler } from '../../src/modules/fleet/application/commands/create-vehicle.handler';
import { CreateVehicleCommand } from '../../src/modules/fleet/application/commands/create-vehicle.command';
import { UpdateVehicleHandler } from '../../src/modules/fleet/application/commands/update-vehicle.handler';
import { UpdateVehicleCommand } from '../../src/modules/fleet/application/commands/update-vehicle.command';
import { RecordVehicleOperationalFormatHandler } from '../../src/modules/fleet/application/commands/record-vehicle-operational-format.handler';
import { toVehicleResponse } from '../../src/modules/fleet/presentation/http/vehicle.mapper';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { GetRentalFileHandler } from '../../src/modules/rentals/application/queries/get-rental-file.handler';
import { GetRentalFileQuery } from '../../src/modules/rentals/application/queries/get-rental-file.query';
import { PrismaReservationRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation.repository';
import { toReservationResponse } from '../../src/modules/reservations/presentation/http/reservation.mapper';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

/**
 * Integración 2026-12-04 (PostgreSQL real):
 * - Vehículo sin fuelMaxLines -> 422 FUEL_MAX_LINES_REQUIRED; edición incompatible con RNC -> 409.
 * - RNC con fuelMaxLines = 8 y 9 líneas -> 422 FUEL_LINES_OUT_OF_RANGE; legado con null -> 422 FUEL_MAX_LINES_REQUIRED.
 * - RNC devolución con odómetro < entrega -> 422 RETURN_ODOMETER_BELOW_DELIVERY.
 * - Expediente toma odometerKm, fuelLevelLines y fuelMaxLines del RNC (nunca de Recepción) y separa actualReturnAt (receivedAt) de closedAt.
 * - Hold vencido registra RESERVATION_HOLD_EXPIRED en audit_events y expone holdExpiredAt.
 */
describe('2026-12-04: fuelMaxLines por vehículo, RNC único y holdExpiredAt (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;
  let ps: PrismaService;

  const org = randomUUID();
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const UID_GER = `uid-fuel-ger-${randomUUID().slice(0, 6)}`;
  let roleIds: Map<string, string>;

  const buildFleetDeps = () => {
    const workContext = {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get('PLATFORM_ADMIN')!,
        roleKey: 'PLATFORM_ADMIN',
        roleName: 'Admin',
        isSystemRole: true,
        isPrivilegedCrossBranch: true,
        permissions: [],
      }),
    };
    const matrixAuth = new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps));
    const fleetAccess = new FleetAccessService(workContext as never, matrixAuth);
    const vehicleRepo = new PrismaFleetVehicleRepository(ps);
    const auditRepo = new PrismaAuditEventRepository(ps);
    return { workContext, matrixAuth, fleetAccess, vehicleRepo, auditRepo };
  };

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    ps = prisma as unknown as PrismaService;

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Velox Fuel QA' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede Fuel QA' } });
    roleIds = await ensureSystemRoles(prisma, org);
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        documentType: 'DNI',
        documentNumber: `7${Date.now().toString().slice(-7)}`,
        fullName: 'Cliente Combustible QA',
        nationality: 'PERUANO',
        status: 'VERDE',
      },
    });
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('valida creación/edición de fuelMaxLines, RNC fuera de rango, odómetro menor a entrega y expediente desde RNC', async () => {
    const { workContext, matrixAuth, fleetAccess, vehicleRepo, auditRepo } = buildFleetDeps();
    const createVehicle = new CreateVehicleHandler(vehicleRepo, fleetAccess, auditRepo);
    const updateVehicle = new UpdateVehicleHandler(vehicleRepo, fleetAccess, auditRepo);
    const recordFormat = new RecordVehicleOperationalFormatHandler(fleetAccess, ps, new SystemClock());

    // 1. Crear vehículo sin fuelMaxLines -> 422 FUEL_MAX_LINES_REQUIRED
    await expect(
      createVehicle.execute(
        new CreateVehicleCommand(
          UID_GER, company, branch, `QAF-${randomUUID().slice(0, 4)}`, 'Toyota', 'Yaris', 5,
          2024, 'Gris', 'SEDAN', 'AVAILABLE', 150, undefined, undefined, 500, 18, false, 150, 180, 220, 35, undefined,
        ),
      ),
    ).rejects.toMatchObject({ code: 'FUEL_MAX_LINES_REQUIRED', httpStatus: 422 });

    // 2. Crear vehículo con fuelMaxLines = 12
    const created = await createVehicle.execute(
      new CreateVehicleCommand(
        UID_GER, company, branch, `QAC-${randomUUID().slice(0, 4)}`, 'Toyota', 'Yaris', 5,
        2024, 'Gris', 'SEDAN', 'AVAILABLE', 150, undefined, undefined, 500, 18, false, 150, 180, 220, 35, 12,
      ),
    );
    expect(toVehicleResponse(created)).toMatchObject({ fuelMaxLines: 12, fuelMaxLinesMissing: false });

    // 3. Vehículo legado con fuelMaxLines = null -> fuelMaxLinesMissing: true y RNC 422 FUEL_MAX_LINES_REQUIRED
    const legacyId = randomUUID();
    await prisma.vehicle.create({
      data: {
        id: legacyId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `QAL-${legacyId.slice(0, 4).toUpperCase()}`,
        brand: 'Kia',
        model: 'Rio',
        fuelPenaltyPerLine: 35,
        fuelMaxLines: null,
      },
    });
    const legacyDomain = await vehicleRepo.findById(legacyId, { organizationId: org, operatingCompanyId: company });
    expect(toVehicleResponse(legacyDomain!)).toMatchObject({ fuelMaxLines: null, fuelMaxLinesMissing: true });

    await expect(
      recordFormat.execute({
        firebaseUid: UID_GER,
        companyId: company,
        branchId: branch,
        vehicleId: legacyId,
        formatType: 'FORMATO_06_RNC',
        processType: 'RENTAL',
        processId: randomUUID(),
        odometerKm: 10000,
        fuelLevelLines: 8,
        data: { fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg', odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg' },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({ code: 'FUEL_MAX_LINES_REQUIRED', httpStatus: 422 });

    // 4. Crear alquiler + devolución sin mileageAtReturn ni fuelLevelAtReturn (solo receivedAt + closedAt distintos)
    const rentalId = randomUUID();
    const returnId = randomUUID();
    const receivedAt = new Date('2026-12-03T15:00:00.000Z');
    const inspectedAt = new Date('2026-12-04T11:00:00.000Z');
    const closedAt = new Date('2026-12-04T12:30:00.000Z');
    await prisma.rental.create({
      data: {
        id: rentalId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId: created.id,
        planCode: 'NORMAL',
        status: 'CLOSED',
        startAt: new Date('2026-12-01T10:00:00.000Z'),
        expectedEndAt: new Date('2026-12-03T10:00:00.000Z'),
        createdBy: UID_GER,
        updatedBy: UID_GER,
      },
    });
    await prisma.rentalReturn.create({
      data: {
        id: returnId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId,
        vehicleId: created.id,
        customerId: customer,
        status: 'CERRADA',
        custodyHolder: 'VELOXRENT',
        mileageAtReturn: 12500, // valor deprecado de Recepción: NO debe pisar al RNC
        fuelLevelAtReturn: 'THREE_QUARTERS',
        scheduledAt: new Date('2026-12-03T10:00:00.000Z'),
        receivedAt,
        inspectedAt,
        closedAt,
        closedBy: UID_GER,
        createdBy: UID_GER,
        updatedBy: UID_GER,
      },
    });

    // 5. RNC fuera de rango (13 > 12) -> 422 FUEL_LINES_OUT_OF_RANGE
    await expect(
      recordFormat.execute({
        firebaseUid: UID_GER,
        companyId: company,
        branchId: branch,
        vehicleId: created.id,
        formatType: 'FORMATO_06_RNC',
        processType: 'RENTAL',
        processId: rentalId,
        odometerKm: 45000,
        fuelLevelLines: 13,
        data: { fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg', odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg' },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({ code: 'FUEL_LINES_OUT_OF_RANGE', httpStatus: 422 });

    // 6. RNC entrega válido (12 líneas, 45000 km)
    await recordFormat.execute({
      firebaseUid: UID_GER,
      companyId: company,
      branchId: branch,
      vehicleId: created.id,
      formatType: 'FORMATO_06_RNC',
      processType: 'RENTAL',
      processId: rentalId,
      odometerKm: 45000,
      fuelLevelLines: 12,
      data: { fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg', odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg' },
      performedBy: 'Inspector QA',
    });

    // 7. Intentar bajar fuelMaxLines a 10 cuando existe lectura de 12 -> 409 FUEL_MAX_LINES_CONFLICT
    await expect(
      updateVehicle.execute(
        new UpdateVehicleCommand(
          UID_GER, created.id, company, branch, undefined, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
          35, 10,
        ),
      ),
    ).rejects.toMatchObject({ code: 'FUEL_MAX_LINES_CONFLICT', httpStatus: 409 });

    // 8. RNC devolución con odómetro menor al de entrega (44900 < 45000) -> 422 RETURN_ODOMETER_BELOW_DELIVERY
    await expect(
      recordFormat.execute({
        firebaseUid: UID_GER,
        companyId: company,
        branchId: branch,
        vehicleId: created.id,
        formatType: 'FORMATO_06_RNC',
        processType: 'RETURN',
        processId: returnId,
        odometerKm: 44900,
        fuelLevelLines: 6,
        data: { fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg', odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg' },
        performedBy: 'Inspector QA',
      }),
    ).rejects.toMatchObject({ code: 'RETURN_ODOMETER_BELOW_DELIVERY', httpStatus: 422 });

    // 9. RNC devolución válido (45800 km, 6 líneas)
    await recordFormat.execute({
      firebaseUid: UID_GER,
      companyId: company,
      branchId: branch,
      vehicleId: created.id,
      formatType: 'FORMATO_06_RNC',
      processType: 'RETURN',
      processId: returnId,
      odometerKm: 45800,
      fuelLevelLines: 6,
      data: { fuelPhotoUrl: 'https://storage.googleapis.com/b/f.jpg', odometerPhotoUrl: 'https://storage.googleapis.com/b/o.jpg' },
      performedBy: 'Inspector QA',
    });

    // 10. Expediente devuelve 45800 km, 6 líneas, fuelMaxLines 12, actualReturnAt = receivedAt y closedAt aparte
    const fileHandler = new GetRentalFileHandler(ps, workContext as never, matrixAuth, auditRepo);
    const file = await fileHandler.execute(new GetRentalFileQuery(rentalId, company, branch, UID_GER));
    expect(file.returnInspection.odometerKm).toBe(45800);
    expect(file.returnInspection.fuelLevelLines).toBe(6);
    expect(file.returnInspection.fuelMaxLines).toBe(12);
    expect(file.fuelMaxLines).toBe(12);
    expect(file.dates.actualReturnAt).toBe(receivedAt.toISOString());
    expect(file.dates.closedAt).toBe(closedAt.toISOString());
  });

  it('hold vencido de una reserva anterior a la ronda 5 registra RESERVATION_HOLD_EXPIRED en auditoría y expone holdExpiredAt', async () => {
    const vehicleId = randomUUID();
    await prisma.vehicle.create({
      data: {
        id: vehicleId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        plate: `QAH-${vehicleId.slice(0, 4).toUpperCase()}`,
        brand: 'Hyundai',
        model: 'Accent',
        fuelPenaltyPerLine: 35,
        fuelMaxLines: 16,
      },
    });

    const repo = new PrismaReservationRepository(ps);
    const createdAt = new Date('2026-12-04T09:00:00.000Z');
    const created = await repo.create({
      organizationId: org,
      operatingCompanyId: company,
      branchId: branch,
      customerId: customer,
      vehicleId,
      channelMode: 'PRESENCIAL',
      startAt: new Date('2026-12-10T10:00:00.000Z'),
      endAt: new Date('2026-12-12T10:00:00.000Z'),
      requiredPaymentAmount: '300.00',
      currency: 'PEN',
      paymentPolicyVersion: 1,
      createdBy: UID_GER,
      now: createdAt,
    });
    // Ronda 5 (16-dic-2026): crear una reserva ya no genera bloqueo temporal del vehiculo.
    expect(created.holdExpiresAt).toBeNull();
    await expect(prisma.reservationVehicleHold.count({ where: { reservationId: created.id } })).resolves.toBe(0);

    // Reserva anterior al cambio: se siembra el bloqueo que antes creaba create() para comprobar que el barrido aun lo depura.
    await prisma.reservationVehicleHold.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        reservationId: created.id,
        vehicleId,
        startsAt: new Date('2026-12-10T10:00:00.000Z'),
        endsAt: new Date('2026-12-12T10:00:00.000Z'),
        channel: 'PRESENCIAL',
        expiresAt: new Date('2026-12-04T09:30:00.000Z'),
        createdAt,
      },
    });

    // Al vencer (09:35Z), el barrido purga, persiste holdExpiredAt y audita RESERVATION_HOLD_EXPIRED
    const purged = await repo.purgeExpiredHolds(new Date('2026-12-04T09:35:00.000Z'));
    expect(purged).toBeGreaterThanOrEqual(1);

    const reloaded = await repo.findById(created.id, {
      organizationId: org,
      operatingCompanyId: company,
      branchId: branch,
    });
    expect(reloaded?.holdExpiredAt).toEqual(new Date('2026-12-04T09:30:00.000Z'));

    const mapped = toReservationResponse(reloaded!, { now: new Date('2026-12-04T09:35:00.000Z') });
    expect(mapped.holdExpiredAt).toBe('2026-12-04T09:30:00.000Z');
    expect(mapped.holdReleasedReason).toBe('EXPIRED');

    const events = await prisma.auditEvent.findMany({
      where: {
        organizationId: org,
        entityType: 'reservation',
        entityId: created.id,
        action: 'RESERVATION_HOLD_EXPIRED',
      },
    });
    expect(events).toHaveLength(1);
    expect(events[0].actorUserId).toBeNull();
  });
});
