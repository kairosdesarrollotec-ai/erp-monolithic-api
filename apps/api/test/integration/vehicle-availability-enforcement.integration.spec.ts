import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { ClockPort } from '../../src/common/application/ports/clock.port';
import { PrismaInquiryRepository } from '../../src/modules/inquiries/infrastructure/persistence/prisma-inquiry.repository';
import { PrismaReservationRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation.repository';
import { ConvertToReservationHandler } from '../../src/modules/inquiries/application/commands/convert-to-reservation.handler';
import { ConvertToReservationCommand } from '../../src/modules/inquiries/application/commands/convert-to-reservation.command';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { ProvisionalQuotingGuard } from '../../src/modules/inquiries/application/services/provisional-quoting.guard';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { PrismaReservationDepositPolicyRepository } from '../../src/modules/parameters/infrastructure/persistence/prisma-reservation-deposit-policy.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { CreateRentalHandler } from '../../src/modules/rentals/application/commands/create-rental.handler';
import { CreateRentalCommand } from '../../src/modules/rentals/application/commands/create-rental.command';
import { CreateRentalFromReservationHandler } from '../../src/modules/rentals/application/commands/create-rental-from-reservation.handler';
import { CreateRentalFromReservationCommand } from '../../src/modules/rentals/application/commands/create-rental-from-reservation.command';
import { CompleteDeliveryHandler } from '../../src/modules/rentals/application/commands/complete-delivery.handler';
import { CompleteDeliveryCommand } from '../../src/modules/rentals/application/commands/complete-delivery.command';
import { SubsanateOperationalObservationHandler } from '../../src/modules/fleet/application/commands/subsanate-operational-observation.handler';
import { SubsanateOperationalObservationCommand } from '../../src/modules/fleet/application/commands/subsanate-operational-observation.command';
import { RecordVehicleOperationalFormatHandler } from '../../src/modules/fleet/application/commands/record-vehicle-operational-format.handler';
import { CompleteQuickInquiryHandler } from '../../src/modules/inquiries/application/commands/complete-quick-inquiry.handler';
import { CompleteQuickInquiryCommand } from '../../src/modules/inquiries/application/commands/complete-quick-inquiry.command';
import { FleetAccessService } from '../../src/modules/fleet/application/services/fleet-access.service';
import { VehicleOperationalAvailabilityService } from '../../src/modules/fleet/application/services/vehicle-operational-availability.service';
import { PrismaFleetAvailabilityAdapter } from '../../src/modules/inquiries/infrastructure/fleet/prisma-fleet-availability.adapter';
import { RentalCreationGuard } from '../../src/modules/rentals/application/services/rental-creation.guard';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

describe('Vehicle Operational Availability Enforcement (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;
  const org = randomUUID();
  let roleIds: Map<string, string>;
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const UID = 'uid-avail-test';

  const fixedDate = new Date('2026-11-20T15:00:00Z');

  class FixedClock extends ClockPort {
    now() {
      return fixedDate;
    }
  }

  const clock = new FixedClock();

  function buildPrismaService(): PrismaService {
    return prisma as unknown as PrismaService;
  }

  function buildRentalRepository(): PrismaRentalRepository {
    const ps = buildPrismaService();
    return new PrismaRentalRepository(
      ps,
      new PrismaRentalExtensionPersistence(ps),
      new PrismaRentalNotaryContractPersistence(ps),
    );
  }

  function buildWorkContext(roleKey = 'FRONT_OFFICE') {
    return {
      authorize: async () => ({
        organizationId: org,
        companyId: company,
        branchId: branch,
        roleId: roleIds.get(roleKey)!,
        roleName: roleKey,
        roleKey: roleKey as any,
      }),
    } as unknown as WorkContextAuthorizationService;
  }

  function buildMatrixAuth() {
    const matrixRepo = new PrismaRolePermissionMatrixRepository(buildPrismaService());
    return new MatrixAuthorizationService(matrixRepo);
  }

  const audit = {
    recordLoginAttempt: async () => undefined,
    recordWorkContextSelection: async () => undefined,
    recordReservationEvent: async () => undefined,
    recordInquiryEvent: async () => undefined,
    recordAdminEvent: async () => undefined,
    recordRentalEvent: async () => undefined,
    recordFleetEvent: async () => undefined,
  } as any;

  let availabilityService: VehicleOperationalAvailabilityService;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa Avail Test' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede Avail Test' } });
    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente Avail Test',
        documentType: 'DNI',
        documentNumber: `D${randomUUID().slice(0, 7)}`,
      },
    });

    // Empleado Gerente para subsanación
    await prisma.employee.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        fullName: 'Carlos Gerente',
        documentType: 'DNI',
        documentNumber: `E${randomUUID().slice(0, 7)}`,
        areaId: 'area-1',
        areaName: 'Operaciones',
        jobTitle: 'Gerente Operativo',
        hireDate: new Date('2025-01-01'),
        firebaseUid: UID,
      },
    });

    availabilityService = new VehicleOperationalAvailabilityService(buildPrismaService(), clock);
  }, 60000);

  async function createTestVehicle(platePrefix = 'V'): Promise<string> {
    const vId = randomUUID();
    await prisma.vehicle.create({
      data: {
        id: vId,
        organizationId: org,
        operatingCompanyId: company,
        plate: `${platePrefix}-${vId.slice(0, 5)}`,
        brand: 'Toyota',
        model: 'Yaris',
        createdAt: fixedDate,
      },
    });
    return vId;
  }

  async function createQuotedInquiry(vehicleId: string): Promise<string> {
    const inquiry = await prisma.inquiry.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        channel: 'WHATSAPP',
        touristUse: true,
        destination: 'Paracas',
        estimatedDays: 3,
        status: 'COTIZADA',
        version: 2,
        createdBy: 'seed-it',
      },
    });
    await prisma.quotation.create({
      data: {
        inquiryId: inquiry.id,
        operatingCompanyId: company,
        vehicleId,
        rateCardVersionId: 'RC-AVAIL',
        destination: 'Paracas',
        estimatedDays: 3,
        amount: '300.00',
        currency: 'PEN',
        validUntil: new Date(fixedDate.getTime() + 10 * 24 * 60 * 60 * 1000),
      },
    });
    return inquiry.id;
  }

  function buildConvertHandler() {
    const ps = buildPrismaService();
    const txManager = new PrismaTransactionManager(ps);
    const inqRepo = new PrismaInquiryRepository(ps);
    const resRepo = new PrismaReservationRepository(ps);
    const outbox = new PrismaOutboxEventRepository(ps);
    const workContext = buildWorkContext('FRONT_OFFICE');
    const policyRepo = new PrismaReservationDepositPolicyRepository(ps);
    const guard = new ProvisionalQuotingGuard(
      { productionReady: false } as any,
      { production: false, allowProvisional: false },
    );
    return new ConvertToReservationHandler(
      inqRepo,
      resRepo,
      workContext,
      audit,
      outbox,
      txManager,
      guard,
      clock,
      policyRepo,
      buildMatrixAuth(),
      availabilityService,
    );
  }

  function buildCreateRentalHandler() {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const txManager = new PrismaTransactionManager(ps);
    const outbox = new PrismaOutboxEventRepository(ps);
    return new CreateRentalHandler(
      rentalRepo,
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, clock),
      clock,
      availabilityService,
    );
  }

  it('1. Bloqueo en ConvertToReservationHandler: 422 con observacion RIO pendiente y con formato vencido; se desbloquea al subsanar o cumplir formato', async () => {
    const vehicleId = await createTestVehicle('CV');
    const convertHandler = buildConvertHandler();

    // 1.1 Bloqueo por Formato 05 RIO pendiente
    const rioRecord = await prisma.vehicleOperationalRecord.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        vehicleId,
        formatType: 'FORMATO_05_RIO',
        performedBy: 'Inspector',
        performedAt: fixedDate,
        observations: 'Falla en frenos',
        observationStatus: 'PENDIENTE',
      },
    });

    const inquiry1 = await createQuotedInquiry(vehicleId);
    await expect(
      convertHandler.execute(
        new ConvertToReservationCommand(
          inquiry1,
          UID,
          company,
          branch,
          2,
          'VIRTUAL',
          new Date(fixedDate.getTime() + 24 * 60 * 60 * 1000),
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // Subsanar observación RIO -> vuelve a estar disponible
    const fleetAccess = new FleetAccessService(buildWorkContext('GERENCIA'), buildMatrixAuth());
    const subsanateHandler = new SubsanateOperationalObservationHandler(
      fleetAccess,
      buildPrismaService(),
      clock,
      audit,
    );
    const subsanated = await subsanateHandler.execute(
      new SubsanateOperationalObservationCommand(
        UID,
        company,
        branch,
        rioRecord.id,
        'Se reemplazaron pastillas de freno en taller oficial',
        'Carlos Gerente',
      ),
    );
    expect(subsanated.observationStatus).toBe('SUBSANADA');
    expect(subsanated.subsanatedByName).toBe('Carlos Gerente');

    // Ahora convertir procede exitosamente
    const res = await convertHandler.execute(
      new ConvertToReservationCommand(
        inquiry1,
        UID,
        company,
        branch,
        2,
        'VIRTUAL',
        new Date(fixedDate.getTime() + 24 * 60 * 60 * 1000),
      ),
    );
    expect(res.reservation.status).toBe('DRAFT');
    // A2 (H10): con la reserva en borrador la consulta sigue COTIZADA hasta confirmar la reserva.
    expect(res.inquiry.status).toBe('COTIZADA');

    // 1.2 Bloqueo por Formato 01 (FIVI) vencido
    const vehicleId2 = await createTestVehicle('VF');
    await prisma.vehicleFormatReminder.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        vehicleId: vehicleId2,
        formatType: 'FORMATO_01_FIVI',
        dueDate: new Date(fixedDate.getTime() - 24 * 60 * 60 * 1000), // Venció ayer
        status: 'OVERDUE',
      },
    });

    const inquiry2 = await createQuotedInquiry(vehicleId2);
    await expect(
      convertHandler.execute(
        new ConvertToReservationCommand(
          inquiry2,
          UID,
          company,
          branch,
          2,
          'VIRTUAL',
          new Date(fixedDate.getTime() + 24 * 60 * 60 * 1000),
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // Registrar Formato 01 -> cumple recordatorio y desbloquea el vehículo
    const fleetAccessMech = new FleetAccessService(buildWorkContext('CAMPO'), buildMatrixAuth());
    const recordFormatHandler = new RecordVehicleOperationalFormatHandler(
      fleetAccessMech,
      buildPrismaService(),
      clock,
    );
    await recordFormatHandler.execute({
      firebaseUid: UID,
      companyId: company,
      branchId: branch,
      vehicleId: vehicleId2,
      formatType: 'FORMATO_01_FIVI',
      data: {
        odometerPhotoUrl: 'https://storage.test/odo.jpg',
        fuelPhotoUrl: 'https://storage.test/fuel.jpg',
      },
      performedBy: 'Mecánico Juan',
    });

    // Ahora procede sin bloqueo
    const res2 = await convertHandler.execute(
      new ConvertToReservationCommand(
        inquiry2,
        UID,
        company,
        branch,
        2,
        'VIRTUAL',
        new Date(fixedDate.getTime() + 24 * 60 * 60 * 1000),
      ),
    );
    expect(res2.reservation.status).toBe('DRAFT');
    // A2 (H10): con la reserva en borrador la consulta sigue COTIZADA hasta confirmar la reserva.
    expect(res2.inquiry.status).toBe('COTIZADA');
  });

  it('2. Bloqueo en CreateRentalHandler (directo) con incidencia GRAVE e incidencia LEVE con aviso', async () => {
    const vehicleId = await createTestVehicle('CR');
    const rentalHandler = buildCreateRentalHandler();

    // 2.1 Crear un alquiler previo para asociarle una incidencia GRAVE
    const prevRental = await prisma.rental.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId,
        planCode: 'NORMAL',
        startAt: fixedDate,
        expectedEndAt: new Date(fixedDate.getTime() + 2 * 24 * 60 * 60 * 1000),
        status: 'ACTIVE',
        version: 1,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    await prisma.incident.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId: prevRental.id,
        type: 'CRASH_OR_DAMAGE',
        severity: 'GRAVE',
        status: 'VIA_LEGAL',
        description: 'Vehículo retenido por robo o vía legal',
        reportedAt: fixedDate,
        responsibleUserId: UID,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    const inquiry = await createQuotedInquiry(vehicleId);
    await expect(
      rentalHandler.execute(
        new CreateRentalCommand(
          UID,
          company,
          branch,
          customer,
          vehicleId,
          'NORMAL',
          fixedDate,
          new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
          inquiry,
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // 2.2 Incidencia LEVE permite la operación y no bloquea
    const vehicleIdLeve = await createTestVehicle('LV');
    const prevRentalLeve = await prisma.rental.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId: vehicleIdLeve,
        planCode: 'NORMAL',
        startAt: fixedDate,
        expectedEndAt: new Date(fixedDate.getTime() + 2 * 24 * 60 * 60 * 1000),
        status: 'ACTIVE',
        version: 1,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    await prisma.incident.create({
      data: {
        id: randomUUID(),
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        rentalId: prevRentalLeve.id,
        type: 'CRASH_OR_DAMAGE',
        severity: 'LEVE',
        status: 'ABIERTA',
        description: 'Rayón superficial en puerta derecha',
        reportedAt: fixedDate,
        responsibleUserId: UID,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    const check = await availabilityService.checkAvailability(vehicleIdLeve);
    expect(check.available).toBe(true);
    expect(check.warnings.length).toBeGreaterThan(0);
    expect(check.warnings[0]).toContain('Advertencia: Incidente LEVE abierto');

    const inquiryLeve = await createQuotedInquiry(vehicleIdLeve);
    const createdRental = await rentalHandler.execute(
      new CreateRentalCommand(
        UID,
        company,
        branch,
        customer,
        vehicleIdLeve,
        'NORMAL',
        fixedDate,
        new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
        inquiryLeve,
      ),
    );
    expect(createdRental.status).toBe('DRAFT');
  });

  it('3. Bloqueo en CreateRentalFromReservationHandler y CompleteDeliveryHandler', async () => {
    const vehicleId = await createTestVehicle('RD');
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const txManager = new PrismaTransactionManager(ps);
    const outbox = new PrismaOutboxEventRepository(ps);

    // Crear reserva confirmada
    const resId = randomUUID();
    await prisma.reservation.create({
      data: {
        id: resId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId,
        channelMode: 'VIRTUAL',
        startAt: fixedDate,
        endAt: new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
        requiredPaymentAmount: 300.0,
        paymentPolicyVersion: 1,
        currency: 'PEN',
        status: 'CONFIRMED',
        paymentValidatedAt: fixedDate,
        documentsCompletedAt: fixedDate,
        confirmedAt: fixedDate,
        createdBy: UID,
      },
    });

    // Bloquear el vehículo con observación de Formato 05 pendiente
    await prisma.vehicleOperationalRecord.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        vehicleId,
        formatType: 'FORMATO_05_RIO',
        performedBy: 'Taller',
        performedAt: fixedDate,
        observations: 'Luces principales quemadas',
        observationStatus: 'PENDIENTE',
      },
    });

    const fromResHandler = new CreateRentalFromReservationHandler(
      rentalRepo,
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
      clock,
      availabilityService,
    );

    await expect(
      fromResHandler.execute(
        new CreateRentalFromReservationCommand(UID, company, branch, resId),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // 3.2 CompleteDeliveryHandler con vehículo bloqueado
    const rentalDeliveryId = randomUUID();
    await prisma.rental.create({
      data: {
        id: rentalDeliveryId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId,
        planCode: 'NORMAL',
        startAt: fixedDate,
        expectedEndAt: new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
        status: 'PENDING_DELIVERY',
        alcoholTestResult: 'FAVORABLE',
        version: 1,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    const fleetVehiclesMock = { updateStatus: jest.fn().mockResolvedValue(undefined) } as any;
    const evidenceRepoMock = { countByType: jest.fn().mockResolvedValue({ photos: 35, videos: 3 }) } as any;
    const syncGateMock = { assertSynced: jest.fn().mockResolvedValue(undefined) } as any;

    const completeDeliveryHandler = new CompleteDeliveryHandler(
      rentalRepo,
      fleetVehiclesMock,
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
      evidenceRepoMock,
      new RentalCreationGuard(rentalRepo, clock),
      clock,
      syncGateMock,
      availabilityService,
    );

    await expect(
      completeDeliveryHandler.execute(
        new CompleteDeliveryCommand(rentalDeliveryId, UID, company, branch, 1, 10000, 16),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'RIO_PENDING_RESOLUTION',
        vehicle: expect.objectContaining({ id: vehicleId }),
        pendingItems: expect.arrayContaining([
          expect.objectContaining({ observations: 'Luces principales quemadas' }),
        ]),
      }),
      status: 422,
    });
  });

  it('4. Unión: consulta «Solo precio» completada a REGISTRADA que intenta convertirse a reserva con vehículo con observación pendiente -> 422 VEHICLE_BLOCKED_BY_PENDING_ISSUES', async () => {
    const vehicleId = await createTestVehicle('SP');
    const convertHandler = buildConvertHandler();

    // 4.1 Crear consulta rápida en SOLO_PRECIO
    const inqRepo = new PrismaInquiryRepository(buildPrismaService());
    const quickInquiry = await inqRepo.createQuick({
      organizationId: org,
      operatingCompanyId: company,
      branchId: branch,
      channel: 'WHATSAPP',
      contactName: 'Cliente Rápido',
      contactPhone: '+51987654321',
      inquiryDetails: 'Consulta precio por 3 días para Paracas',
      inquiryDate: fixedDate,
      createdBy: UID,
    });
    expect(quickInquiry.status).toBe('SOLO_PRECIO');

    // 4.2 Completar la consulta a REGISTRADA
    const completeHandler = new CompleteQuickInquiryHandler(
      inqRepo,
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      clock,
    );
    const completed = await completeHandler.execute(
      new CompleteQuickInquiryCommand(
        UID,
        company,
        branch,
        quickInquiry.id,
        1,
        {
          destination: 'Paracas',
          estimatedDays: 3,
          touristUse: true,
        },
        customer,
      ),
    );
    expect(completed.status).toBe('REGISTRADA');
    expect(completed.id).toBe(quickInquiry.id);

    // 4.3 Cotizar la consulta para tener cotización vigente
    await prisma.inquiry.update({
      where: { id: quickInquiry.id },
      data: { status: 'COTIZADA' },
    });
    await prisma.quotation.create({
      data: {
        inquiryId: quickInquiry.id,
        operatingCompanyId: company,
        vehicleId,
        rateCardVersionId: 'RC-AVAIL',
        destination: 'Paracas',
        estimatedDays: 3,
        amount: '350.00',
        currency: 'PEN',
        validUntil: new Date(fixedDate.getTime() + 10 * 24 * 60 * 60 * 1000),
      },
    });

    // 4.4 Bloquear el vehículo con observación de Formato 05 RIO pendiente
    await prisma.vehicleOperationalRecord.create({
      data: {
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        vehicleId,
        formatType: 'FORMATO_05_RIO',
        performedBy: 'Inspector Taller',
        performedAt: fixedDate,
        observations: 'Líquido de frenos bajo y fuga detectada',
        observationStatus: 'PENDIENTE',
      },
    });

    // 4.5 Intentar convertir a reserva -> recibe 422 VEHICLE_BLOCKED_BY_PENDING_ISSUES
    await expect(
      convertHandler.execute(
        new ConvertToReservationCommand(
          quickInquiry.id,
          UID,
          company,
          branch,
          2,
          'VIRTUAL',
          new Date(fixedDate.getTime() + 24 * 60 * 60 * 1000),
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
        detail: 'No disponible: Formato 05 (RIO) con observación pendiente de subsanación',
      }),
      status: 422,
    });
  });

  it('5. Defecto 2: creación de Formato 05 RIO vía RecordVehicleOperationalFormatHandler siempre registra PENDIENTE (ignora subsanacion=SI), bloquea los 5 puntos y se desbloquea al subsanar', async () => {
    const ps = buildPrismaService();
    const access = new FleetAccessService(buildWorkContext('CAMPO'), buildMatrixAuth());
    const recordFormatHandler = new RecordVehicleOperationalFormatHandler(access, ps, clock);
    const availabilityAdapter = new PrismaFleetAvailabilityAdapter(ps, availabilityService);
    const convertHandler = buildConvertHandler();
    const rentalHandler = buildCreateRentalHandler();
    const rentalRepo = buildRentalRepository();
    const txManager = new PrismaTransactionManager(ps);
    const outbox = new PrismaOutboxEventRepository(ps);

    // 5.1 Registrar Formato 05 RIO con subsanacion = 'NO' -> observation_status debe ser PENDIENTE
    const vehicleId = await createTestVehicle('D2');
    const recordPending = await recordFormatHandler.execute({
      firebaseUid: UID,
      companyId: company,
      branchId: branch,
      vehicleId,
      formatType: 'FORMATO_05_RIO',
      performedBy: 'Inspector Taller',
      data: {
        descripcion: 'Falla en amortiguador delantero',
        subsanacion: 'NO',
      },
    });

    expect(recordPending.observationStatus).toBe('PENDIENTE');
    expect(recordPending.observations).toBe('Falla en amortiguador delantero');

    const dbRecord = await prisma.vehicleOperationalRecord.findUnique({
      where: { id: recordPending.id },
    });
    expect(dbRecord?.observationStatus).toBe('PENDIENTE');
    expect(dbRecord?.observations).toBe('Falla en amortiguador delantero');

    // Comprobar bloqueo en los 5 puntos operativos:

    // Punto 1: Cotizar (PrismaFleetAvailabilityAdapter.checkEligibility)
    const eligibility = await availabilityAdapter.checkEligibility({
      vehicleId,
      organizationId: org,
      operatingCompanyId: company,
      branchId: branch,
      destination: 'Lima urbana',
      estimatedDays: 3,
    });
    expect(eligibility.eligible).toBe(false);
    if (!eligibility.eligible) {
      expect(eligibility.reason).toContain('Formato 05 (RIO) con observación pendiente de subsanación');
    }

    // Punto 2: Convertir a reserva (ConvertToReservationHandler) -> 422 VEHICLE_BLOCKED_BY_PENDING_ISSUES
    const inqId = await createQuotedInquiry(vehicleId);
    await expect(
      convertHandler.execute(
        new ConvertToReservationCommand(
          inqId,
          UID,
          company,
          branch,
          2,
          'VIRTUAL',
          new Date(fixedDate.getTime() + 24 * 60 * 60 * 1000),
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // Punto 3: Crear alquiler directo (CreateRentalHandler) -> 422 VEHICLE_BLOCKED_BY_PENDING_ISSUES
    await expect(
      rentalHandler.execute(
        new CreateRentalCommand(
          UID,
          company,
          branch,
          customer,
          vehicleId,
          'NORMAL',
          fixedDate,
          new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
          inqId,
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // Punto 4: Crear alquiler desde reserva (CreateRentalFromReservationHandler) -> 422 VEHICLE_BLOCKED_BY_PENDING_ISSUES
    const resId = randomUUID();
    await prisma.reservation.create({
      data: {
        id: resId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId,
        channelMode: 'VIRTUAL',
        startAt: fixedDate,
        endAt: new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
        requiredPaymentAmount: 300.0,
        paymentPolicyVersion: 1,
        currency: 'PEN',
        status: 'CONFIRMED',
        paymentValidatedAt: fixedDate,
        documentsCompletedAt: fixedDate,
        confirmedAt: fixedDate,
        createdBy: UID,
      },
    });

    const fromResHandler = new CreateRentalFromReservationHandler(
      rentalRepo,
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
      clock,
      availabilityService,
    );

    await expect(
      fromResHandler.execute(
        new CreateRentalFromReservationCommand(UID, company, branch, resId),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
      }),
      status: 422,
    });

    // Punto 5: Completar entrega (CompleteDeliveryHandler) -> 422 VEHICLE_BLOCKED_BY_PENDING_ISSUES
    const rentalDeliveryId = randomUUID();
    await prisma.rental.create({
      data: {
        id: rentalDeliveryId,
        organizationId: org,
        operatingCompanyId: company,
        branchId: branch,
        customerId: customer,
        vehicleId,
        planCode: 'NORMAL',
        startAt: fixedDate,
        expectedEndAt: new Date(fixedDate.getTime() + 3 * 24 * 60 * 60 * 1000),
        status: 'PENDING_DELIVERY',
        alcoholTestResult: 'FAVORABLE',
        version: 1,
        createdBy: UID,
        updatedBy: UID,
      },
    });

    const fleetVehiclesMock = { updateStatus: jest.fn().mockResolvedValue(undefined) } as any;
    const evidenceRepoMock = { countByType: jest.fn().mockResolvedValue({ photos: 35, videos: 3 }) } as any;
    const syncGateMock = { assertSynced: jest.fn().mockResolvedValue(undefined) } as any;

    const deliveryHandler = new CompleteDeliveryHandler(
      rentalRepo,
      fleetVehiclesMock,
      buildWorkContext('FRONT_OFFICE'),
      buildMatrixAuth(),
      txManager,
      audit,
      outbox,
      evidenceRepoMock,
      new RentalCreationGuard(rentalRepo, clock),
      clock,
      syncGateMock,
      availabilityService,
    );

    await expect(
      deliveryHandler.execute(
        new CompleteDeliveryCommand(rentalDeliveryId, UID, company, branch, 1, 10000, 16),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'RIO_PENDING_RESOLUTION',
        vehicle: expect.objectContaining({ id: vehicleId }),
        pendingItems: expect.arrayContaining([
          expect.objectContaining({ observations: expect.any(String) }),
        ]),
      }),
      status: 422,
    });

    // 5.2 Registrar Formato 05 RIO con data.subsanacion = 'SI' -> servidor ignora subsanacion y registra PENDIENTE
    const vehicleIdSubsanated = await createTestVehicle('D2S');
    const recordSubsanated = await recordFormatHandler.execute({
      firebaseUid: UID,
      companyId: company,
      branchId: branch,
      vehicleId: vehicleIdSubsanated,
      formatType: 'FORMATO_05_RIO',
      performedBy: 'Inspector Taller',
      data: {
        descripcion: 'Foco posterior roto',
        subsanacion: 'SI',
        sugerencia: 'Se reemplazó foco en inventario',
      },
    });

    // a) Verificar que queda PENDIENTE y campos de subsanación en null (en devuelto y DB)
    expect(recordSubsanated.observationStatus).toBe('PENDIENTE');
    expect(recordSubsanated.subsanatedBy).toBeNull();
    expect(recordSubsanated.subsanatedByName).toBeNull();
    expect(recordSubsanated.subsanatedAt).toBeNull();
    expect(recordSubsanated.subsanacionAction).toBeNull();

    const dbRecordPending = await prisma.vehicleOperationalRecord.findUnique({
      where: { id: recordSubsanated.id },
    });
    expect(dbRecordPending?.observationStatus).toBe('PENDIENTE');
    expect(dbRecordPending?.subsanatedBy).toBeNull();
    expect(dbRecordPending?.subsanatedByName).toBeNull();
    expect(dbRecordPending?.subsanatedAt).toBeNull();
    expect(dbRecordPending?.subsanacionAction).toBeNull();

    // b) Verificar que el vehículo queda bloqueado con motivo de Formato 05 pendiente
    const checkBlocked = await availabilityService.checkAvailability(vehicleIdSubsanated);
    expect(checkBlocked.available).toBe(false);
    expect(checkBlocked.blockingReasons).toContain(
      'No disponible: Formato 05 (RIO) con observación pendiente de subsanación',
    );

    // c) Subsanar con el handler de subsanación con una acción correctiva
    const fleetAccessGerencia = new FleetAccessService(buildWorkContext('GERENCIA'), buildMatrixAuth());
    const subsanateHandler = new SubsanateOperationalObservationHandler(
      fleetAccessGerencia,
      ps,
      clock,
      audit,
    );
    const subsanatedResult = await subsanateHandler.execute(
      new SubsanateOperationalObservationCommand(
        UID,
        company,
        branch,
        recordSubsanated.id,
        'Se reemplazó foco en inventario',
        'Carlos Gerente',
      ),
    );

    expect(subsanatedResult.observationStatus).toBe('SUBSANADA');
    expect(subsanatedResult.subsanatedBy).toBe(UID);
    expect(subsanatedResult.subsanatedByName).toBe('Carlos Gerente');
    expect(subsanatedResult.subsanatedAt).toEqual(fixedDate);
    expect(subsanatedResult.subsanacionAction).toBe('Se reemplazó foco en inventario');

    const dbRecordSub = await prisma.vehicleOperationalRecord.findUnique({
      where: { id: recordSubsanated.id },
    });
    expect(dbRecordSub?.observationStatus).toBe('SUBSANADA');
    expect(dbRecordSub?.subsanatedBy).toBe(UID);
    expect(dbRecordSub?.subsanatedByName).toBe('Carlos Gerente');
    expect(dbRecordSub?.subsanatedAt).toEqual(fixedDate);
    expect(dbRecordSub?.subsanacionAction).toBe('Se reemplazó foco en inventario');

    // d) Verificar que el vehículo vuelve a estar disponible
    const checkSub = await availabilityService.checkAvailability(vehicleIdSubsanated);
    expect(checkSub.available).toBe(true);
    expect(checkSub.blockingReasons).toEqual([]);
  });
});
