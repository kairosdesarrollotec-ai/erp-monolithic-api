import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../../src/modules/audit/application/services/user-actor-name-resolver.service';
import { UserActivityTrackerService } from '../../src/modules/audit/application/services/user-activity-tracker.service';
import { GetEntityTimelineHandler } from '../../src/modules/audit/application/queries/get-entity-timeline.handler';
import { GetUserActivityHandler } from '../../src/modules/audit/application/queries/get-user-activity.handler';
import { RegisterInquiryHandler } from '../../src/modules/inquiries/application/commands/register-inquiry.handler';
import { RegisterInquiryCommand } from '../../src/modules/inquiries/application/commands/register-inquiry.command';
import { PrismaInquiryRepository } from '../../src/modules/inquiries/infrastructure/persistence/prisma-inquiry.repository';
import { PrismaRentalRepository } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from '../../src/modules/rentals/infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaReservationRepository } from '../../src/modules/reservations/infrastructure/persistence/prisma-reservation.repository';
import { PrismaReturnRepository } from '../../src/modules/returns/infrastructure/persistence/prisma-return.repository';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { PrismaAdminUserRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-admin-user.repository';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { SystemClock } from '../../src/common/application/ports/clock.port';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { InquiryStatus } from '../../src/modules/inquiries/domain/inquiry-status';

describe('Audit, Responsables, Sesiones y Línea de Tiempo (Postgres real kairos_verify)', () => {
  jest.setTimeout(30000);

  let db: TestDatabase;
  let prisma: PrismaClient;
  const org = randomUUID();
  let roleIds: Map<string, string>;
  const company = randomUUID();
  const branch = randomUUID();
  const customer = randomUUID();
  const vehicle = randomUUID();

  const UID_GERENTE = `uid-ger-${randomUUID().slice(0, 8)}`;
  const UID_ASESOR = `uid-ase-${randomUUID().slice(0, 8)}`;
  const UID_OPERADOR = `uid-ope-${randomUUID().slice(0, 8)}`;

  let prismaService: PrismaService;
  let matrixAuth: MatrixAuthorizationService;
  let nameResolver: UserActorNameResolverService;
  let activityTracker: UserActivityTrackerService;
  let timelineHandler: GetEntityTimelineHandler;
  let userActivityHandler: GetUserActivityHandler;
  let inquiryRepo: PrismaInquiryRepository;
  let auditRepo: PrismaAuditEventRepository;

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    prismaService = prisma as unknown as PrismaService;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.create({ data: { id: company, organizationId: org, name: 'Empresa Auditoría IT' } });
    await prisma.branch.create({ data: { id: branch, companyId: company, name: 'Sede Principal IT' } });

    await prisma.customer.create({
      data: {
        id: customer,
        organizationId: org,
        operatingCompanyId: company,
        fullName: 'Cliente de Prueba Auditoría',
        documentType: 'DNI',
        documentNumber: `D${randomUUID().slice(0, 7)}`,
        status: 'VERDE',
      },
    });

    await prisma.vehicle.create({
      data: {
        id: vehicle,
        organizationId: org,
        operatingCompanyId: company,
        plate: `AUD-${vehicle.slice(0, 5)}`,
        brand: 'Toyota',
        model: 'Hilux',
      },
    });

    // Crear empleados colaboradores
    await prisma.employee.createMany({
      data: [
        {
          id: randomUUID(),
          firebaseUid: UID_GERENTE,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          documentType: 'DNI',
          documentNumber: `D${randomUUID().slice(0, 7)}`,
          fullName: 'Valeria Gerente',
          email: 'valeria@empresa.com',
          areaId: 'area-ops',
          areaName: 'Operaciones',
          jobTitle: 'Gerente Operativo',
          hireDate: new Date('2025-01-01'),
          status: 'PLANILLA',
        },
        {
          id: randomUUID(),
          firebaseUid: UID_ASESOR,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          documentType: 'DNI',
          documentNumber: `D${randomUUID().slice(0, 7)}`,
          fullName: 'María Elena Asesora',
          email: 'maria@empresa.com',
          areaId: 'area-com',
          areaName: 'Comercial',
          jobTitle: 'Asesora de Ventas',
          hireDate: new Date('2025-01-01'),
          status: 'PLANILLA',
        },
        {
          id: randomUUID(),
          firebaseUid: UID_OPERADOR,
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          documentType: 'DNI',
          documentNumber: `D${randomUUID().slice(0, 7)}`,
          fullName: 'Juan Operador',
          email: 'juan@empresa.com',
          areaId: 'area-ops',
          areaName: 'Operaciones',
          jobTitle: 'Operador de Flota',
          hireDate: new Date('2025-01-01'),
          status: 'PLANILLA',
        },
      ],
    });

    const matrixRepo = new PrismaRolePermissionMatrixRepository(prismaService);
    matrixAuth = new MatrixAuthorizationService(matrixRepo);
    nameResolver = new UserActorNameResolverService(prismaService);
    auditRepo = new PrismaAuditEventRepository(prismaService);
    activityTracker = new UserActivityTrackerService(prismaService);
    timelineHandler = new GetEntityTimelineHandler(prismaService, matrixAuth, nameResolver);
    userActivityHandler = new GetUserActivityHandler(prismaService, matrixAuth, nameResolver);
    inquiryRepo = new PrismaInquiryRepository(prismaService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('1. Rastreo de Sesiones de Servidor y Throttle (UserActivityTrackerService)', () => {
    it('inicia sesión en base de datos y emite evento SESSION_STARTED en primer request del día', async () => {
      await activityTracker.trackActivity({
        organizationId: org,
        companyId: company,
        branchId: branch,
        userId: UID_ASESOR,
      });

      const sessions = await prisma.userSession.findMany({
        where: { userId: UID_ASESOR, operatingCompanyId: company },
      });
      expect(sessions.length).toBeGreaterThanOrEqual(1);

      const latest = sessions[0];
      expect(latest.userId).toBe(UID_ASESOR);
      expect(latest.operatingCompanyId).toBe(company);
      expect(latest.branchId).toBe(branch);

      const auditEvent = await prisma.auditEvent.findFirst({
        where: {
          organizationId: org,
          actorUserId: UID_ASESOR,
          action: 'SESSION_STARTED',
        },
      });
      expect(auditEvent).not.toBeNull();
      expect(auditEvent?.entityType).toBe('user_session');
    });

    it('aplica throttle de 5 min: múltiples requests dentro de 5 min no generan escrituras adicionales', async () => {
      const beforeSessions = await prisma.userSession.findMany({
        where: { userId: UID_ASESOR, operatingCompanyId: company },
      });
      const initialUpdatedAt = beforeSessions[0].updatedAt;

      // Realizar 3 requests consecutivos
      for (let i = 0; i < 3; i++) {
        await activityTracker.trackActivity({
          organizationId: org,
          companyId: company,
          branchId: branch,
          userId: UID_ASESOR,
        });
      }

      const afterSessions = await prisma.userSession.findMany({
        where: { userId: UID_ASESOR, operatingCompanyId: company },
      });
      expect(afterSessions[0].updatedAt.getTime()).toBe(initialUpdatedAt.getTime());
    });
  });

  describe('2. Resolución y Persistencia de createdByName en entidades operativas', () => {
    it('resuelve el nombre del usuario desde Employee y lo guarda en Inquiry.createdByName', async () => {
      const mockWorkContext = {
        authorize: async () => ({
          organizationId: org,
          companyId: company,
          branchId: branch,
          roleId: roleIds.get('FRONT_OFFICE')!,
          roleName: 'FRONT_OFFICE',
          roleKey: 'FRONT_OFFICE',
        }),
      } as any;

      const registerHandler = new RegisterInquiryHandler(
        inquiryRepo,
        mockWorkContext,
        matrixAuth,
        nameResolver,
      );

      const command = new RegisterInquiryCommand(
        UID_ASESOR,
        company,
        branch,
        'WHATSAPP',
        true,
        { destination: 'Valle Sagrado', estimatedDays: 3 },
        customer,
      );

      const registered = await registerHandler.execute(command);
      expect(registered.createdBy).toBe(UID_ASESOR);
      expect(registered.createdByName).toBe('María Elena Asesora');

      // Verificar persistencia en base de datos Postgres real
      const inDb = await prisma.inquiry.findUnique({ where: { id: registered.id } });
      expect(inDb?.createdBy).toBe(UID_ASESOR);
      expect(inDb?.createdByName).toBe('María Elena Asesora');
    });
  });

  describe('3. Control de Acceso RBAC (AUDIT.VIEW_ACTORS) en consultas y filtros', () => {
    let testInquiryId: string;

    beforeAll(async () => {
      const inq = await prisma.inquiry.create({
        data: {
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          customerId: customer,
          channel: 'WHATSAPP',
          touristUse: false,
          destination: 'Arequipa Ciudad',
          estimatedDays: 2,
          status: 'REGISTRADA',
          version: 1,
          createdBy: UID_ASESOR,
          createdByName: 'María Elena Asesora',
        },
      });
      testInquiryId = inq.id;

      // Registrar eventos de auditoría para la consulta
      await auditRepo.recordInquiryEvent({
        organizationId: org,
        operatingCompanyId: company,
        inquiryId: testInquiryId,
        actorUserId: UID_ASESOR,
        action: 'INQUIRY_REGISTERED',
        changes: { status: 'PENDIENTE' },
      });
    });

    it('GetEntityTimelineHandler rechaza con 403 ForbiddenException cuando el usuario no tiene AUDIT.VIEW_ACTORS', async () => {
      await expect(
        timelineHandler.execute({
          organizationId: org,
          companyId: company,
          branchId: branch,
          firebaseUid: UID_OPERADOR,
          roleId: roleIds.get('OPERADOR')!,
          entityType: 'inquiry',
          entityId: testInquiryId,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('GetEntityTimelineHandler devuelve línea de tiempo detallada cuando el rol es GERENCIA (posee AUDIT.VIEW_ACTORS)', async () => {
      const timeline = await timelineHandler.execute({
        organizationId: org,
        companyId: company,
        branchId: branch,
        firebaseUid: UID_GERENTE,
        roleId: roleIds.get('GERENCIA')!,
        entityType: 'inquiry',
        entityId: testInquiryId,
      });

      expect(timeline.entityType).toBe('inquiry');
      expect(timeline.entityId).toBe(testInquiryId);
      expect(timeline.total).toBeGreaterThanOrEqual(1);
      expect(timeline.items[0].action).toBe('Consulta registrada');
      expect(timeline.items[0].actorUserId).toBe(UID_ASESOR);
      expect(timeline.items[0].actorName).toBe('María Elena Asesora');
    });

    it('GetUserActivityHandler rechaza con 403 ForbiddenException cuando el usuario no tiene AUDIT.VIEW_ACTORS', async () => {
      await expect(
        userActivityHandler.execute({
          organizationId: org,
          companyId: company,
          branchId: branch,
          firebaseUid: UID_OPERADOR,
          roleId: roleIds.get('OPERADOR')!,
          userId: UID_ASESOR,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('GetUserActivityHandler devuelve actividad consolidada de usuarios para GERENCIA', async () => {
      const activity = await userActivityHandler.execute({
        organizationId: org,
        companyId: company,
        branchId: branch,
        firebaseUid: UID_GERENTE,
        roleId: roleIds.get('GERENCIA')!,
        userId: UID_ASESOR,
      });

      expect(activity.totalUsers).toBe(1);
      const userItem = activity.items[0];
      expect(userItem.userId).toBe(UID_ASESOR);
      expect(userItem.userName).toBe('María Elena Asesora');
      expect(userItem.sessionsCount).toBeGreaterThanOrEqual(1);
      expect(userItem.lastRecords.inquiry?.id).toBe(testInquiryId);
    });

    it('filtro createdBy en PrismaInquiryRepository filtra por usuario creador', async () => {
      const results = await inquiryRepo.list({
        scope: { companyId: company },
        createdBy: UID_ASESOR,
      });

      expect(results.length).toBeGreaterThanOrEqual(1);
      for (const item of results) {
        expect(item.createdBy).toBe(UID_ASESOR);
      }

      const emptyResults = await inquiryRepo.list({
        scope: { companyId: company },
        createdBy: 'uid-inexistente',
      });
      expect(emptyResults.length).toBe(0);
    });

    it('findLastLoginByUids en PrismaAdminUserRepository resuelve: con sesión, con LOGIN_ATTEMPT SUCCESS y null sin nada', async () => {
      const adminUserRepo = new PrismaAdminUserRepository(prisma as unknown as PrismaService);

      const UID_WITH_SESSION = `uid-sess-${randomUUID().slice(0, 8)}`;
      const UID_WITH_LOGIN_SUCCESS = `uid-logsucc-${randomUUID().slice(0, 8)}`;
      const EMAIL_LOGIN_SUCCESS = `logsucc-${randomUUID().slice(0, 8)}@veloxrent.pe`;
      const UID_WITHOUT_NOTHING = `uid-nothing-${randomUUID().slice(0, 8)}`;
      const UID_WITH_LOGIN_FAILURE = `uid-logfail-${randomUUID().slice(0, 8)}`;
      const EMAIL_LOGIN_FAILURE = `logfail-${randomUUID().slice(0, 8)}@veloxrent.pe`;

      const sessionDate = new Date('2026-11-28T16:00:00Z');
      const loginSuccessDate = new Date('2026-11-25T11:00:00Z');

      // 1. Usuario con sesión en user_sessions
      await prisma.userSession.create({
        data: {
          id: randomUUID(),
          organizationId: org,
          operatingCompanyId: company,
          branchId: branch,
          userId: UID_WITH_SESSION,
          startedAt: sessionDate,
          lastActivityAt: sessionDate,
        },
      });

      // 2. Usuario sin sesión pero con LOGIN_ATTEMPT exitoso (guardado como entityType: auth, entityId: email, outcome: SUCCESS)
      await prisma.auditEvent.create({
        data: {
          organizationId: org,
          actorUserId: null,
          entityType: 'auth',
          entityId: EMAIL_LOGIN_SUCCESS,
          action: 'LOGIN_ATTEMPT',
          changes: { outcome: 'SUCCESS' },
          createdAt: loginSuccessDate,
        },
      });

      // 3. Usuario con LOGIN_ATTEMPT fallido (no debe contar)
      await prisma.auditEvent.create({
        data: {
          organizationId: org,
          actorUserId: null,
          entityType: 'auth',
          entityId: EMAIL_LOGIN_FAILURE,
          action: 'LOGIN_ATTEMPT',
          changes: { outcome: 'FAILURE', reason: 'INVALID_CREDENTIALS' },
          createdAt: new Date('2026-11-29T12:00:00Z'),
        },
      });

      const result = await adminUserRepo.findLastLoginByUids(
        [UID_WITH_SESSION, UID_WITH_LOGIN_SUCCESS, UID_WITH_LOGIN_FAILURE, UID_WITHOUT_NOTHING],
        {
          [UID_WITH_SESSION]: 'session@veloxrent.pe',
          [UID_WITH_LOGIN_SUCCESS]: EMAIL_LOGIN_SUCCESS,
          [UID_WITH_LOGIN_FAILURE]: EMAIL_LOGIN_FAILURE,
          [UID_WITHOUT_NOTHING]: 'nothing@veloxrent.pe',
        },
      );

      // Verificaciones en Postgres real:
      // a) Con sesión devuelve fecha de user_sessions
      expect(result[UID_WITH_SESSION]?.toISOString()).toBe(sessionDate.toISOString());
      // b) Solo con LOGIN_ATTEMPT SUCCESS devuelve fecha del evento
      expect(result[UID_WITH_LOGIN_SUCCESS]?.toISOString()).toBe(loginSuccessDate.toISOString());
      // c) Con solo LOGIN_ATTEMPT FAILURE devuelve null
      expect(result[UID_WITH_LOGIN_FAILURE]).toBeNull();
      // d) Sin nada devuelve null
      expect(result[UID_WITHOUT_NOTHING]).toBeNull();
    });

    it('(Punto 4) usuario con AUDIT.VIEW_ACTORS en empresa A recibe 404 al pedir timeline de expediente de empresa B', async () => {
      // 1. Crear empresa B en la misma organización con su cliente y vehículo
      const companyB = randomUUID();
      const branchB = randomUUID();
      const customerB = randomUUID();
      const vehicleB = randomUUID();

      await prisma.company.create({ data: { id: companyB, organizationId: org, name: 'Empresa B Otra' } });
      await prisma.branch.create({ data: { id: branchB, companyId: companyB, name: 'Sede B' } });

      await prisma.customer.create({
        data: {
          id: customerB,
          organizationId: org,
          operatingCompanyId: companyB,
          fullName: 'Cliente Empresa B',
          documentType: 'DNI',
          documentNumber: `B${randomUUID().slice(0, 7)}`,
          status: 'VERDE',
        },
      });

      await prisma.vehicle.create({
        data: {
          id: vehicleB,
          organizationId: org,
          operatingCompanyId: companyB,
          plate: `B-${vehicleB.slice(0, 5)}`,
          brand: 'Toyota',
          model: 'Yaris',
        },
      });

      // 2. Crear un rental en la empresa B
      const rentalBId = randomUUID();
      await prisma.rental.create({
        data: {
          id: rentalBId,
          organizationId: org,
          operatingCompanyId: companyB,
          branchId: branchB,
          customerId: customerB,
          vehicleId: vehicleB,
          planCode: 'NORMAL',
          status: 'DRAFT',
          startAt: new Date('2026-12-01T10:00:00Z'),
          expectedEndAt: new Date('2026-12-05T10:00:00Z'),
          createdBy: UID_ASESOR,
          updatedBy: UID_ASESOR,
        },
      });

      // 3. Crear evento de auditoría para ese rental de empresa B
      await prisma.auditEvent.create({
        data: {
          organizationId: org,
          entityType: 'rental',
          entityId: rentalBId,
          action: 'RENTAL_CREATED',
          actorUserId: UID_ASESOR,
        },
      });

      // 4. El usuario solicita timeline contextuado en empresa A (company)
      // Debe recibir 404 NotFoundException porque el expediente pertenece a empresa B
      await expect(
        timelineHandler.execute({
          organizationId: org,
          companyId: company, // Empresa A
          branchId: branch,
          firebaseUid: UID_GERENTE,
          roleId: roleIds.get('GERENCIA')!,
          entityType: 'rental',
          entityId: rentalBId,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
