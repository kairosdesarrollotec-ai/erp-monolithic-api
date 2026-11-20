import { randomUUID } from 'crypto';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { RentalCreationGuard } from '../../src/modules/rentals/application/services/rental-creation.guard';
import { SystemClock } from '../../src/common/application/ports/clock.port';
import { CreateRentalHandler } from '../../src/modules/rentals/application/commands/create-rental.handler';
import { CreateRentalCommand } from '../../src/modules/rentals/application/commands/create-rental.command';
import { GetRentalHandler } from '../../src/modules/rentals/application/queries/get-rental.handler';
import { GetRentalQuery } from '../../src/modules/rentals/application/queries/get-rental.query';
import { ListRentalsHandler } from '../../src/modules/rentals/application/queries/list-rentals.handler';
import { ListRentalsQuery } from '../../src/modules/rentals/application/queries/list-rentals.query';
import { GetRentalFileHandler } from '../../src/modules/rentals/application/queries/get-rental-file.handler';
import { GetRentalFileQuery } from '../../src/modules/rentals/application/queries/get-rental-file.query';
import { GetRentalControlHandler } from '../../src/modules/reporting/application/queries/get-rental-control.handler';
import { GetRentalControlQuery } from '../../src/modules/reporting/application/queries/get-rental-control.query';
import { GetVehicleMonthlyHandler } from '../../src/modules/reporting/application/queries/get-vehicle-monthly.handler';
import { GetVehicleMonthlyQuery } from '../../src/modules/reporting/application/queries/get-vehicle-monthly.query';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { VehicleOperationalAvailabilityService } from '../../src/modules/fleet/application/services/vehicle-operational-availability.service';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

/**
 * Prueba de aislamiento multiempresa para el modulo de alquileres.
 * SECURITY_RISK: un alquiler de Empresa A no debe ser visible desde el contexto de Empresa B.
 * Cubre el requisito de aislamiento de datos por operatingCompanyId + branchId.
 */
describe('Rentals — aislamiento multiempresa (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;

  const org = randomUUID();
  /** key de rol de sistema -> role_id sembrado para `org` (roles dinamicos). */
  let roleIds: Map<string, string>;
  const companyA = randomUUID();
  const branchA = randomUUID();
  const companyB = randomUUID();
  const branchB = randomUUID();
  const customerA = randomUUID();
  const vehicleA = randomUUID();
  const customerB = randomUUID();
  const vehicleB = randomUUID();

  const UID_A = 'uid-it-tenant-a';
  const UID_B = 'uid-it-tenant-b';

  function buildPrismaService(): PrismaService {
    return prisma as unknown as PrismaService;
  }

  function buildAvailabilityService(): VehicleOperationalAvailabilityService {
    return new VehicleOperationalAvailabilityService(buildPrismaService(), new SystemClock());
  }

  function buildRentalRepository(): PrismaRentalRepository {
    const ps = buildPrismaService();
    return new PrismaRentalRepository(
      ps,
      new PrismaRentalExtensionPersistence(ps),
      new PrismaRentalNotaryContractPersistence(ps),
    );
  }

  function buildWorkContext(companyId: string, branchId: string, roleKey: string = 'FRONT_OFFICE') {
    return {
      authorize: async () => ({
        userId: roleKey === 'PLATFORM_ADMIN' ? 'admin-user-uuid' : 'staff-user-uuid',
        organizationId: org,
        companyId,
        branchId,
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

  const recordedAuditEvents: any[] = [];
  function buildAudit() {
    return {
      recordLoginAttempt: async () => undefined,
      recordWorkContextSelection: async () => undefined,
      recordReservationEvent: async () => undefined,
      recordInquiryEvent: async () => undefined,
      recordAdminEvent: async () => undefined,
      recordRentalEvent: async (e: any) => { recordedAuditEvents.push(e); },
    } as any;
  }

  /** BR-CON-003: un alquiler nace siempre de una Consulta COTIZADA (con Quotation vigente) del mismo cliente y vehiculo. */
  async function quotedInquiry(companyId: string, branchId: string, customerId: string, vehicleId: string): Promise<string> {
    const inquiry = await prisma.inquiry.create({
      data: {
        organizationId: org,
        operatingCompanyId: companyId,
        branchId,
        customerId,
        channel: 'WHATSAPP',
        touristUse: true,
        destination: 'Vilcashuaman',
        estimatedDays: 5,
        status: 'COTIZADA',
        version: 2,
        createdBy: 'seed-it',
      },
    });
    await prisma.quotation.create({
      data: {
        inquiryId: inquiry.id,
        operatingCompanyId: companyId,
        vehicleId,
        rateCardVersionId: 'RC-IT',
        destination: 'Vilcashuaman',
        estimatedDays: 5,
        amount: '500.00',
        currency: 'PEN',
        validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    return inquiry.id;
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.createMany({
      data: [
        { id: companyA, organizationId: org, name: 'Empresa A Isolation' },
        { id: companyB, organizationId: org, name: 'Empresa B Isolation' },
      ],
    });
    await prisma.branch.createMany({
      data: [
        { id: branchA, companyId: companyA, name: 'Sede A Isolation' },
        { id: branchB, companyId: companyB, name: 'Sede B Isolation' },
      ],
    });
    await prisma.customer.createMany({
      data: [
        {
          id: customerA,
          organizationId: org,
          operatingCompanyId: companyA,
          fullName: 'Cliente Empresa A',
          documentType: 'DNI',
          documentNumber: `A${randomUUID().slice(0, 7)}`,
        },
        {
          id: customerB,
          organizationId: org,
          operatingCompanyId: companyB,
          fullName: 'Cliente Empresa B',
          documentType: 'DNI',
          documentNumber: `B${randomUUID().slice(0, 7)}`,
        },
      ],
    });
    await prisma.vehicle.createMany({
      data: [
        {
          id: vehicleA,
          organizationId: org,
          operatingCompanyId: companyA,
          plate: `A-${vehicleA.slice(0, 6)}`,
          brand: 'Honda',
          model: 'Fit',
        },
        {
          id: vehicleB,
          organizationId: org,
          operatingCompanyId: companyB,
          plate: `B-${vehicleB.slice(0, 6)}`,
          brand: 'Mazda',
          model: 'CX-3',
        },
      ],
    });
  }, 60000);

  afterAll(async () => {
    if (db) await db.stop();
  });

  it('alquiler de Empresa A NO es visible desde el contexto de Empresa B (GetRental retorna 404)', async () => {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();
    const workContextA = buildWorkContext(companyA, branchA);

    // Crear alquiler en Empresa A
    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContextA,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
      buildAvailabilityService(),
    );
    const rentalA = await createHandler.execute(
      new CreateRentalCommand(
        UID_A,
        companyA,
        branchA,
        customerA,
        vehicleA,
        'NORMAL',
        new Date('2026-10-20T09:00:00Z'),
        new Date('2026-10-25T09:00:00Z'),
        await quotedInquiry(companyA, branchA, customerA, vehicleA),
      ),
    );
    expect(rentalA.status).toBe('DRAFT');
    expect(rentalA.operatingCompanyId).toBe(companyA);

    // Intentar leer desde el contexto de Empresa B → debe lanzar NotFoundException
    const workContextB = buildWorkContext(companyB, branchB);
    const getHandler = new GetRentalHandler(rentalRepo, workContextB, matrixAuth);

    await expect(
      getHandler.execute(new GetRentalQuery(rentalA.id, UID_B, companyB, branchB)),
    ).rejects.toThrow(NotFoundException);
  }, 60000);

  it('listRentals en Empresa B no retorna alquileres de Empresa A', async () => {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();
    const workContextA = buildWorkContext(companyA, branchA);

    // Crear un alquiler en Empresa A
    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContextA,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
      buildAvailabilityService(),
    );
    await createHandler.execute(
      new CreateRentalCommand(
        UID_A,
        companyA,
        branchA,
        customerA,
        vehicleA,
        'NORMAL',
        new Date('2026-11-10T09:00:00Z'),
        new Date('2026-11-15T09:00:00Z'),
        await quotedInquiry(companyA, branchA, customerA, vehicleA),
      ),
    );

    // Listar alquileres desde el contexto de Empresa B → no debe aparecer ninguno de A
    const workContextB = buildWorkContext(companyB, branchB);
    const listHandler = new ListRentalsHandler(rentalRepo, workContextB, matrixAuth);
    const resultB = await listHandler.execute(new ListRentalsQuery(UID_B, companyB, branchB));

    const rentalIdsB = resultB.map((r) => r.operatingCompanyId);
    expect(rentalIdsB.every((cid) => cid === companyB)).toBe(true);
  }, 60000);

  it('aislamiento de repositorio directo: findById con scope de Empresa B no retorna alquiler de Empresa A', async () => {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();
    const workContextA = buildWorkContext(companyA, branchA);

    // Crear alquiler en Empresa A
    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContextA,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
      buildAvailabilityService(),
    );
    const rentalA = await createHandler.execute(
      new CreateRentalCommand(
        UID_A,
        companyA,
        branchA,
        customerA,
        vehicleA,
        'NORMAL',
        new Date('2026-12-01T09:00:00Z'),
        new Date('2026-12-05T09:00:00Z'),
        await quotedInquiry(companyA, branchA, customerA, vehicleA),
      ),
    );

    // Consultar directo al repo con scope de Empresa B
    const result = await rentalRepo.findById(rentalA.id, {
      organizationId: org,
      operatingCompanyId: companyB,
      branchId: branchB,
    });

    expect(result).toBeNull();
  }, 60000);

  it('@SC-EXP-002.03: GetRentalFileHandler sobre alquiler de Empresa A invocado desde Empresa B es denegado (403) y auditado', async () => {
    const ps = buildPrismaService();
    const rentalRepo = buildRentalRepository();
    const outbox = new PrismaOutboxEventRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const matrixAuth = buildMatrixAuth();
    const audit = buildAudit();
    const workContextA = buildWorkContext(companyA, branchA);

    const createHandler = new CreateRentalHandler(
      rentalRepo,
      workContextA,
      matrixAuth,
      txManager,
      audit,
      outbox,
      new RentalCreationGuard(rentalRepo, new SystemClock()),
      new SystemClock(),
      buildAvailabilityService(),
    );
    const rentalA = await createHandler.execute(
      new CreateRentalCommand(
        UID_A,
        companyA,
        branchA,
        customerA,
        vehicleA,
        'NORMAL',
        new Date('2026-10-10T09:00:00Z'),
        new Date('2026-10-15T09:00:00Z'),
        await quotedInquiry(companyA, branchA, customerA, vehicleA),
      ),
    );

    const workContextBAdmin = buildWorkContext(companyB, branchB, 'PLATFORM_ADMIN');
    const fileHandlerB = new GetRentalFileHandler(
      ps,
      workContextBAdmin,
      matrixAuth,
      audit,
    );

    await expect(
      fileHandlerB.execute(new GetRentalFileQuery(rentalA.id, companyB, branchB, UID_B)),
    ).rejects.toThrow(ForbiddenException);

    expect(
      recordedAuditEvents.some(
        (e) => e.action === 'CROSS_COMPANY_ACCESS_DENIED' && e.rentalId === rentalA.id,
      ),
    ).toBe(true);
  }, 60000);

  it('GetRentalControlHandler y GetVehicleMonthlyHandler en Empresa B no retornan alquileres ni vehículos de Empresa A', async () => {
    const ps = buildPrismaService();
    const matrixAuth = buildMatrixAuth();
    const workContextBAdmin = buildWorkContext(companyB, branchB, 'PLATFORM_ADMIN');

    const controlHandlerB = new GetRentalControlHandler(
      ps,
      workContextBAdmin,
      matrixAuth,
    );
    const controlB = await controlHandlerB.execute(
      new GetRentalControlQuery(UID_B, companyB, branchB, '2026-10'),
    );
    expect(controlB.companyId).toBe(companyB);
    expect(controlB.items.every((i) => i.vehiclePlate.startsWith('B-'))).toBe(true);

    const vmHandlerB = new GetVehicleMonthlyHandler(
      ps,
      workContextBAdmin,
      matrixAuth,
    );
    const vmB = await vmHandlerB.execute(
      new GetVehicleMonthlyQuery(UID_B, companyB, branchB, '2026-10'),
    );
    expect(vmB.companyId).toBe(companyB);
    expect(vmB.vehicles.every((v) => v.plate.startsWith('B-'))).toBe(true);
  }, 60000);
});
