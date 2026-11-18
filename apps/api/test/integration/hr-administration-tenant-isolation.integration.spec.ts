import { randomUUID } from 'crypto';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaTransactionManager } from '../../src/common/persistence/prisma-transaction-manager';
import { ClockPort } from '../../src/common/application/ports/clock.port';
import type { AuditEventRepositoryPort } from '../../src/modules/audit/application/ports/audit-event-repository.port';
import { PrismaEmployeeRepository } from '../../src/modules/hr-administration/infrastructure/persistence/prisma-employee.repository';
import { PrismaTaskRepository } from '../../src/modules/hr-administration/infrastructure/persistence/prisma-task.repository';
import { PrismaTaskNotificationAdapter } from '../../src/modules/hr-administration/infrastructure/persistence/prisma-task-notification.adapter';
import { PrismaHrAreaRepository } from '../../src/modules/hr-administration/infrastructure/persistence/prisma-hr-area.repository';
import { ensureHrAreasForCompany } from '../../src/modules/hr-administration/infrastructure/persistence/hr-areas-seeder';
import { UpdateHrAreaFunctionsHandler } from '../../src/modules/hr-administration/application/commands/update-hr-area-functions.handler';
import { UpdateHrAreaFunctionsCommand } from '../../src/modules/hr-administration/application/commands/update-hr-area-functions.command';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { HrAdministrationAccessService } from '../../src/modules/hr-administration/application/services/hr-administration-access.service';
import { CreateEmployeeHandler } from '../../src/modules/hr-administration/application/commands/create-employee.handler';
import { CreateEmployeeCommand } from '../../src/modules/hr-administration/application/commands/create-employee.command';
import { ListEmployeesHandler } from '../../src/modules/hr-administration/application/queries/list-employees.handler';
import { ListEmployeesQuery } from '../../src/modules/hr-administration/application/queries/list-employees.query';
import { CreateTaskHandler } from '../../src/modules/hr-administration/application/commands/create-task.handler';
import { CreateTaskCommand } from '../../src/modules/hr-administration/application/commands/create-task.command';
import { CompleteTaskStepHandler } from '../../src/modules/hr-administration/application/commands/complete-task-step.handler';
import { CompleteTaskStepCommand } from '../../src/modules/hr-administration/application/commands/complete-task-step.command';
import { EditTaskHandler } from '../../src/modules/hr-administration/application/commands/edit-task.handler';
import { EditTaskCommand } from '../../src/modules/hr-administration/application/commands/edit-task.command';
import { DeleteTaskHandler } from '../../src/modules/hr-administration/application/commands/delete-task.handler';
import { DeleteTaskCommand } from '../../src/modules/hr-administration/application/commands/delete-task.command';
import { NotifyOverdueTasksHandler } from '../../src/modules/hr-administration/application/commands/notify-overdue-tasks.handler';
import { ListTasksHandler } from '../../src/modules/hr-administration/application/queries/list-tasks.handler';
import { ListTasksQuery } from '../../src/modules/hr-administration/application/queries/list-tasks.query';
import { GetTaskHandler } from '../../src/modules/hr-administration/application/queries/get-task.handler';
import { GetTaskQuery } from '../../src/modules/hr-administration/application/queries/get-task.query';
import {
  TaskNotFoundError,
  TaskStepsRequiredError,
} from '../../src/modules/hr-administration/domain/task-errors';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

class MutableClock extends ClockPort {
  constructor(private current: Date) {
    super();
  }
  now(): Date {
    return new Date(this.current.getTime());
  }
  set(next: Date): void {
    this.current = next;
  }
}

/**
 * Prueba de aislamiento multiempresa para el modulo HR-Administration.
 * SECURITY_RISK: un empleado de Empresa A no debe ser visible desde el contexto de Empresa B.
 * Cubre el requisito de aislamiento de datos por operatingCompanyId + branchId.
 * BDD ref: BR-ADP-001 (datos de asistencia/empleo son de la empresa donde trabaja el empleado).
 */
describe('HR-Administration — aislamiento multiempresa (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;

  const org = randomUUID();
  let roleIds: Map<string, string>;
  const companyA = randomUUID();
  const branchA = randomUUID();
  const branchA2 = randomUUID();
  const companyB = randomUUID();
  const branchB = randomUUID();

  const UID_A = 'uid-adp-tenant-a';
  const UID_B = 'uid-adp-tenant-b';

  function buildPrismaService(): PrismaService {
    return prisma as unknown as PrismaService;
  }

  function buildWorkContext(companyId: string, branchId: string) {
    return {
      authorize: async () => ({
        organizationId: org,
        companyId,
        branchId,
        roleId: roleIds.get('HR_MANAGER')!,
        roleName: 'HR_MANAGER',
        roleKey: 'HR_MANAGER' as const,
      }),
    } as unknown as WorkContextAuthorizationService;
  }

  function buildMatrixAuth() {
    // Mockeado: esta suite prueba aislamiento de datos, no enforcement de permisos.
    // MatrixAuthorizationService con DB real requeriría sembrar la matriz completa.
    return {
      assertAllowed: async () => undefined,
      isAllowed: async () => true, // 22-oct: el listado consulta VIEW_EMPLOYEE_DOCUMENT via isActionAllowed
    } as unknown as MatrixAuthorizationService;
  }

  function buildAudit(): AuditEventRepositoryPort {
    return {
      recordHrAdministrationEvent: async () => undefined,
    } as unknown as AuditEventRepositoryPort;
  }

  function buildHrAccess(companyId: string, branchId: string): HrAdministrationAccessService {
    return new HrAdministrationAccessService(
      buildWorkContext(companyId, branchId),
      buildMatrixAuth(),
    );
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;
    roleIds = await ensureSystemRoles(prisma, org);

    await prisma.company.createMany({
      data: [
        { id: companyA, organizationId: org, name: 'Empresa A ADP Isolation' },
        { id: companyB, organizationId: org, name: 'Empresa B ADP Isolation' },
      ],
    });
    await prisma.branch.createMany({
      data: [
        { id: branchA, companyId: companyA, name: 'Sede A ADP Isolation' },
        { id: branchA2, companyId: companyA, name: 'Sede A2 ADP Isolation' },
        { id: branchB, companyId: companyB, name: 'Sede B ADP Isolation' },
      ],
    });

    // WorkContextAuthorizationService está mockeado — no se necesitan registros de userProfile en la DB.
  }, 60000);

  afterAll(async () => {
    if (prisma) {
      const adpCompanies = await prisma.company.findMany({
        where: { name: { in: ['Empresa A ADP Isolation', 'Empresa B ADP Isolation'] } },
        select: { id: true, organizationId: true },
      });
      const orgIds = Array.from(new Set([org, ...adpCompanies.map((c) => c.organizationId)]));
      const compIds = Array.from(new Set([companyA, companyB, ...adpCompanies.map((c) => c.id)]));
      await prisma.notificationReadModel.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.employeeTask.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.employee.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.branch.deleteMany({ where: { companyId: { in: compIds } } });
      await prisma.hrArea.deleteMany({ where: { operatingCompanyId: { in: compIds } } });
      await prisma.company.deleteMany({ where: { id: { in: compIds } } });
      await prisma.role.deleteMany({ where: { organizationId: { in: orgIds } } });
    }
    if (db) await db.stop();
  });

  it('empleado de Empresa A NO aparece al listar desde el contexto de Empresa B', async () => {
    const ps = buildPrismaService();
    const employeeRepo = new PrismaEmployeeRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const audit = buildAudit();

    // Crear empleado en Empresa A
    const accessA = buildHrAccess(companyA, branchA);
    const createHandler = new CreateEmployeeHandler(accessA, employeeRepo, txManager, audit);
    const employeeA = await createHandler.execute(
      new CreateEmployeeCommand(
        UID_A, companyA, branchA,
        'DNI', '12345678',
        'Colaborador Empresa A',
        'area-ops', 'Operaciones', 'Conductor',
        new Date('2026-01-15'),
      ),
    );
    expect(employeeA.operatingCompanyId).toBe(companyA);

    // Listar desde el contexto de Empresa B → no debe aparecer ninguno de A
    const accessB = buildHrAccess(companyB, branchB);
    const listHandler = new ListEmployeesHandler(accessB, employeeRepo);
    const { items: resultB } = await listHandler.execute(
      new ListEmployeesQuery(UID_B, companyB, branchB),
    );

    const companyIds = resultB.map((e) => e.operatingCompanyId);
    expect(companyIds.every((cid) => cid === companyB)).toBe(true);
    expect(resultB.find((e) => e.id === employeeA.id)).toBeUndefined();
  }, 60000);

  it('listEmployees en Empresa B devuelve solo sus propios empleados', async () => {
    const ps = buildPrismaService();
    const employeeRepo = new PrismaEmployeeRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const audit = buildAudit();

    // Crear empleado en Empresa B
    const accessB = buildHrAccess(companyB, branchB);
    const createHandler = new CreateEmployeeHandler(accessB, employeeRepo, txManager, audit);
    const employeeB = await createHandler.execute(
      new CreateEmployeeCommand(
        UID_B, companyB, branchB,
        'DNI', '87654321',
        'Colaborador Empresa B',
        'area-admin', 'Administración', 'Asistente',
        new Date('2026-02-01'),
      ),
    );
    expect(employeeB.operatingCompanyId).toBe(companyB);

    const listHandler = new ListEmployeesHandler(accessB, employeeRepo);
    const { items: resultB } = await listHandler.execute(
      new ListEmployeesQuery(UID_B, companyB, branchB),
    );

    expect(resultB.length).toBeGreaterThanOrEqual(1);
    expect(resultB.every((e) => e.operatingCompanyId === companyB)).toBe(true);
  }, 60000);

  it('aislamiento de repositorio directo: findMany con filtro de empresa no mezcla datos', async () => {
    const ps = buildPrismaService();
    const employeeRepo = new PrismaEmployeeRepository(ps);

    const { items: resultA } = await employeeRepo.findMany({
      organizationId: org, companyId: companyA, branchId: branchA, limit: 50, offset: 0,
    });
    expect(resultA.every((e) => e.operatingCompanyId === companyA)).toBe(true);

    const { items: resultB } = await employeeRepo.findMany({
      organizationId: org, companyId: companyB, branchId: branchB, limit: 50, offset: 0,
    });
    expect(resultB.every((e) => e.operatingCompanyId === companyB)).toBe(true);

    // Los conjuntos de IDs son disjuntos
    const idsA = new Set(resultA.map((e) => e.id));
    const idsB = new Set(resultB.map((e) => e.id));
    const intersection = [...idsA].filter((id) => idsB.has(id));
    expect(intersection).toHaveLength(0);
  }, 60000);

  describe('REQ-VR-17: Pendientes con checklist — Integración PostgreSQL real', () => {
    function buildTaskSuite(
      companyId: string,
      branchId: string,
      clock: MutableClock = new MutableClock(new Date('2026-11-13T10:00:00-05:00')),
      audit: AuditEventRepositoryPort = buildAudit(),
    ) {
      const ps = buildPrismaService();
      const employeeRepo = new PrismaEmployeeRepository(ps);
      const taskRepo = new PrismaTaskRepository(ps);
      const notificationAdapter = new PrismaTaskNotificationAdapter(ps);
      const txManager = new PrismaTransactionManager(ps);
      const access = buildHrAccess(companyId, branchId);

      return {
        employeeRepo,
        taskRepo,
        notificationAdapter,
        txManager,
        clock,
        audit,
        createEmployeeHandler: new CreateEmployeeHandler(access, employeeRepo, txManager, audit),
        createTaskHandler: new CreateTaskHandler(access, taskRepo, employeeRepo, txManager, clock, audit),
        completeStepHandler: new CompleteTaskStepHandler(access, taskRepo, employeeRepo, txManager, clock, audit),
        editTaskHandler: new EditTaskHandler(access, taskRepo, txManager, clock, audit),
        deleteTaskHandler: new DeleteTaskHandler(access, taskRepo, txManager, audit),
        listTasksHandler: new ListTasksHandler(access, taskRepo, employeeRepo),
        getTaskHandler: new GetTaskHandler(access, taskRepo, employeeRepo),
        notifyOverdueHandler: new NotifyOverdueTasksHandler(taskRepo, notificationAdapter, txManager, clock, audit),
      };
    }

    it('SC-ADP-PROP-10: Aislamiento de pendientes entre empresas y entre sedes en listar, obtener, marcar, editar y borrar', async () => {
      const suiteA = buildTaskSuite(companyA, branchA);
      const suiteA2 = buildTaskSuite(companyA, branchA2); // Otra sede de la misma empresa
      const suiteB = buildTaskSuite(companyB, branchB); // Otra empresa

      const empA = await suiteA.createEmployeeHandler.execute(
        new CreateEmployeeCommand(
          UID_A,
          companyA,
          branchA,
          'DNI',
          '70000001',
          'Colaborador Tareas Sede A',
          'area-ops',
          'Operaciones',
          'Analista',
          new Date('2026-03-01'),
        ),
      );

      const taskA = await suiteA.createTaskHandler.execute(
        new CreateTaskCommand(
          UID_A,
          companyA,
          branchA,
          empA.id,
          'Pendiente exclusivo de Empresa A / Sede A',
          ['Paso 1 de A', 'Paso 2 de A'],
          '2026-11-25',
        ),
      );

      // 1. Listar desde otra empresa (B) y desde otra sede (A2) no devuelve el pendiente
      const listFromB = await suiteB.listTasksHandler.execute(new ListTasksQuery(UID_B, companyB, branchB));
      expect(listFromB.find((t) => t.id === taskA.id)).toBeUndefined();

      const listFromA2 = await suiteA2.listTasksHandler.execute(new ListTasksQuery(UID_A, companyA, branchA2));
      expect(listFromA2.find((t) => t.id === taskA.id)).toBeUndefined();

      // 2. Obtener por ID desde otra empresa o sede -> TaskNotFoundError
      await expect(
        suiteB.getTaskHandler.execute(new GetTaskQuery(taskA.id, UID_B, companyB, branchB)),
      ).rejects.toThrow(TaskNotFoundError);

      await expect(
        suiteA2.getTaskHandler.execute(new GetTaskQuery(taskA.id, UID_A, companyA, branchA2)),
      ).rejects.toThrow(TaskNotFoundError);

      // 3. Marcar paso desde otra empresa o sede -> TaskNotFoundError
      await expect(
        suiteB.completeStepHandler.execute(
          new CompleteTaskStepCommand(taskA.id, taskA.steps[0].id, true, UID_B, companyB, branchB),
        ),
      ).rejects.toThrow(TaskNotFoundError);

      await expect(
        suiteA2.completeStepHandler.execute(
          new CompleteTaskStepCommand(taskA.id, taskA.steps[0].id, true, UID_A, companyA, branchA2),
        ),
      ).rejects.toThrow(TaskNotFoundError);

      // 4. Editar desde otra empresa o sede -> TaskNotFoundError
      await expect(
        suiteB.editTaskHandler.execute(
          new EditTaskCommand(taskA.id, UID_B, companyB, branchB, taskA.version, 'Intento cruzar empresa'),
        ),
      ).rejects.toThrow(TaskNotFoundError);

      await expect(
        suiteA2.editTaskHandler.execute(
          new EditTaskCommand(taskA.id, UID_A, companyA, branchA2, taskA.version, 'Intento cruzar sede'),
        ),
      ).rejects.toThrow(TaskNotFoundError);

      // 5. Borrar desde otra empresa o sede -> TaskNotFoundError
      await expect(
        suiteB.deleteTaskHandler.execute(new DeleteTaskCommand(taskA.id, UID_B, companyB, branchB)),
      ).rejects.toThrow(TaskNotFoundError);

      await expect(
        suiteA2.deleteTaskHandler.execute(new DeleteTaskCommand(taskA.id, UID_A, companyA, branchA2)),
      ).rejects.toThrow(TaskNotFoundError);

      // El pendiente sigue intacto en Empresa A / Sede A
      const intact = await suiteA.getTaskHandler.execute(new GetTaskQuery(taskA.id, UID_A, companyA, branchA));
      expect(intact.title).toBe('Pendiente exclusivo de Empresa A / Sede A');
      expect(intact.completedSteps).toBe(0);
    }, 60000);

    it('Cierre automático al marcar el último paso y reapertura al agregar un paso (Caso límite 2)', async () => {
      const suite = buildTaskSuite(companyA, branchA);
      const emp = await suite.createEmployeeHandler.execute(
        new CreateEmployeeCommand(
          UID_A,
          companyA,
          branchA,
          'DNI',
          '70000002',
          'Colaborador Cierre y Reapertura',
          'area-ops',
          'Operaciones',
          'Analista',
          new Date('2026-03-01'),
        ),
      );

      const created = await suite.createTaskHandler.execute(
        new CreateTaskCommand(UID_A, companyA, branchA, emp.id, 'Tarea de 2 pasos', ['Paso 1', 'Paso 2']),
      );
      expect(created.status).toBe('PENDIENTE');
      expect(created.progress).toBe('0 de 2');
      expect(created.closedAt).toBeNull();

      // Marcar paso 1 -> sigue PENDIENTE
      const afterStep1 = await suite.completeStepHandler.execute(
        new CompleteTaskStepCommand(created.id, created.steps[0].id, true, UID_A, companyA, branchA),
      );
      expect(afterStep1.status).toBe('PENDIENTE');
      expect(afterStep1.progress).toBe('1 de 2');
      expect(afterStep1.closedAt).toBeNull();

      // Marcar paso 2 (último) -> cierre automático a HECHO
      const afterStep2 = await suite.completeStepHandler.execute(
        new CompleteTaskStepCommand(created.id, created.steps[1].id, true, UID_A, companyA, branchA),
      );
      expect(afterStep2.status).toBe('HECHO');
      expect(afterStep2.progress).toBe('2 de 2');
      expect(afterStep2.closedAt).not.toBeNull();

      // Agregar un 3er paso -> reapertura automática a PENDIENTE
      const reopened = await suite.editTaskHandler.execute(
        new EditTaskCommand(
          created.id,
          UID_A,
          companyA,
          branchA,
          afterStep2.version,
          undefined,
          undefined,
          ['Paso 3 nuevo'],
        ),
      );
      expect(reopened.status).toBe('PENDIENTE');
      expect(reopened.progress).toBe('2 de 3');
      expect(reopened.closedAt).toBeNull();
    }, 60000);

    it('Aviso de vencido una sola vez; segundo aviso tras reprogramar a futuro y vencer; y aislamiento de fallos entre pendientes', async () => {
      // Limpiar posibles pendientes previos de esta organización de prueba
      await prisma.employeeTask.deleteMany({ where: { organizationId: org } });

      const clock = new MutableClock(new Date('2026-11-13T10:00:00-05:00'));
      const suite = buildTaskSuite(companyA, branchA, clock);

      const emp = await suite.createEmployeeHandler.execute(
        new CreateEmployeeCommand(
          UID_A,
          companyA,
          branchA,
          'DNI',
          '70000003',
          'Colaborador Notificaciones Vencimiento',
          'area-ops',
          'Operaciones',
          'Analista',
          new Date('2026-03-01'),
        ),
      );
      const recipientUid = `uid-notif-${randomUUID()}`;
      await prisma.employee.update({
        where: { id: emp.id },
        data: { firebaseUid: recipientUid },
      });

      const task = await suite.createTaskHandler.execute(
        new CreateTaskCommand(
          UID_A,
          companyA,
          branchA,
          emp.id,
          'Pendiente con vencimiento',
          ['Paso único'],
          '2026-11-10',
        ),
      );

      // 1. Primera corrida: vence el 2026-11-10 y hoy es 2026-11-13 -> emite 1 notificación
      const run1 = await suite.notifyOverdueHandler.execute();
      expect(run1.checked).toBe(1);
      expect(run1.notified).toBe(1);

      const notifsAfterRun1 = await prisma.notificationReadModel.findMany({
        where: { recipientFirebaseUid: recipientUid },
      });
      expect(notifsAfterRun1).toHaveLength(1);
      expect(notifsAfterRun1[0].sourceEventId).toBe(`task-overdue:${task.id}:2026-11-10`);

      // 2. Segunda corrida al día siguiente: no repite aviso
      clock.set(new Date('2026-11-14T10:00:00-05:00'));
      const run2 = await suite.notifyOverdueHandler.execute();
      expect(run2.checked).toBe(0);
      expect(run2.notified).toBe(0);

      // Incluso invocando el adaptador directamente con el mismo vencimiento, skipDuplicates evita error sin abortar transacción
      const duplicateAttempt = await suite.notificationAdapter.notifyOverdue({
        organizationId: org,
        operatingCompanyId: companyA,
        branchId: branchA,
        recipientFirebaseUid: recipientUid,
        taskId: task.id,
        taskTitle: task.title,
        dueDateLima: new Date('2026-11-10T00:00:00.000Z'),
      });
      expect(duplicateAttempt).toBe(false);

      // 3. Reprogramar a fecha futura (2026-11-20) -> limpia overdueNotifiedAt
      const currentTask = await suite.getTaskHandler.execute(new GetTaskQuery(task.id, UID_A, companyA, branchA));
      const rescheduled = await suite.editTaskHandler.execute(
        new EditTaskCommand(
          task.id,
          UID_A,
          companyA,
          branchA,
          currentTask.version,
          undefined,
          '2026-11-20',
        ),
      );
      expect(rescheduled.overdueNotifiedAt).toBeNull();

      // Antes de que termine el 2026-11-20 en Lima -> no notifica
      clock.set(new Date('2026-11-20T22:00:00-05:00'));
      const runBeforeDue = await suite.notifyOverdueHandler.execute();
      expect(runBeforeDue.notified).toBe(0);

      // Cuando pasa el 2026-11-20 (ej. 2026-11-21 Lima) -> emite segunda notificación con nuevo sourceEventId
      clock.set(new Date('2026-11-21T08:00:00-05:00'));
      const run3 = await suite.notifyOverdueHandler.execute();
      expect(run3.checked).toBe(1);
      expect(run3.notified).toBe(1);

      const notifsAfterRun3 = await prisma.notificationReadModel.findMany({
        where: { recipientFirebaseUid: recipientUid },
        orderBy: { createdAt: 'asc' },
      });
      expect(notifsAfterRun3).toHaveLength(2);
      expect(notifsAfterRun3.map((n) => n.sourceEventId)).toEqual([
        `task-overdue:${task.id}:2026-11-10`,
        `task-overdue:${task.id}:2026-11-20`,
      ]);

      // 4. Aislamiento de fallos: si un pendiente falla al notificar, los demás se siguen procesando
      const failingTask = await suite.createTaskHandler.execute(
        new CreateTaskCommand(
          UID_A,
          companyA,
          branchA,
          emp.id,
          'Pendiente que simulará fallo',
          ['Paso 1'],
          '2026-11-15',
        ),
      );
      const healthyTask = await suite.createTaskHandler.execute(
        new CreateTaskCommand(
          UID_A,
          companyA,
          branchA,
          emp.id,
          'Pendiente sano que sí se notifica',
          ['Paso 1'],
          '2026-11-15',
        ),
      );

      const failingAudit: AuditEventRepositoryPort = {
        recordHrAdministrationEvent: async (event) => {
          if (event.entityId === failingTask.id) {
            throw new Error('Error simulado en auditoría dentro de la transacción');
          }
        },
      } as unknown as AuditEventRepositoryPort;

      const isolatedSuite = buildTaskSuite(companyA, branchA, clock, failingAudit);
      const runIsolated = await isolatedSuite.notifyOverdueHandler.execute();
      expect(runIsolated.checked).toBe(2);
      expect(runIsolated.notified).toBe(1);

      const dbFailing = await prisma.employeeTask.findUnique({ where: { id: failingTask.id } });
      const dbHealthy = await prisma.employeeTask.findUnique({ where: { id: healthyTask.id } });
      expect(dbFailing?.overdueNotifiedAt).toBeNull(); // Revertido por rollback de su propia transacción
      expect(dbHealthy?.overdueNotifiedAt).not.toBeNull(); // Persistido exitosamente

      await prisma.employeeTask.deleteMany({ where: { id: { in: [failingTask.id, healthyTask.id] } } });
    }, 60000);

    it('Borrado en cascada de pasos y rechazo de edición que dejaría 0 pasos sin guardar nada', async () => {
      const suite = buildTaskSuite(companyA, branchA);
      const emp = await suite.createEmployeeHandler.execute(
        new CreateEmployeeCommand(
          UID_A,
          companyA,
          branchA,
          'DNI',
          '70000004',
          'Colaborador Cascada y Pasos Mínimos',
          'area-ops',
          'Operaciones',
          'Analista',
          new Date('2026-03-01'),
        ),
      );

      const task = await suite.createTaskHandler.execute(
        new CreateTaskCommand(
          UID_A,
          companyA,
          branchA,
          emp.id,
          'Título Original Intacto',
          ['Paso A', 'Paso B'],
        ),
      );
      expect(task.steps).toHaveLength(2);

      // 1. Intentar editar removiendo ambos pasos sin agregar ninguno -> TaskStepsRequiredError y no guarda nada en DB
      await expect(
        suite.editTaskHandler.execute(
          new EditTaskCommand(
            task.id,
            UID_A,
            companyA,
            branchA,
            task.version,
            'Título que NO debe persistirse',
            undefined,
            undefined,
            [task.steps[0].id, task.steps[1].id],
          ),
        ),
      ).rejects.toThrow(TaskStepsRequiredError);

      const dbTaskAfterRejectedEdit = await prisma.employeeTask.findUnique({
        where: { id: task.id },
        include: { steps: true },
      });
      expect(dbTaskAfterRejectedEdit?.title).toBe('Título Original Intacto');
      expect(dbTaskAfterRejectedEdit?.version).toBe(1);
      expect(dbTaskAfterRejectedEdit?.steps).toHaveLength(2);

      // 2. Borrar el pendiente elimina en cascada sus pasos en PostgreSQL
      const stepsBeforeDelete = await prisma.employeeTaskStep.count({ where: { taskId: task.id } });
      expect(stepsBeforeDelete).toBe(2);

      await suite.deleteTaskHandler.execute(new DeleteTaskCommand(task.id, UID_A, companyA, branchA));

      const dbTaskAfterDelete = await prisma.employeeTask.findUnique({ where: { id: task.id } });
      const stepsAfterDelete = await prisma.employeeTaskStep.count({ where: { taskId: task.id } });
      expect(dbTaskAfterDelete).toBeNull();
      expect(stepsAfterDelete).toBe(0);
    }, 60000);
  });
  it('REQ-VR-14: actualiza permanentFunctions en hr_areas para Empresa A sin alterar Empresa B y registra auditoría', async () => {
    const ps = buildPrismaService();
    await ensureHrAreasForCompany(prisma, org, companyA);
    await ensureHrAreasForCompany(prisma, org, companyB);

    const areaRepo = new PrismaHrAreaRepository(ps);
    const txManager = new PrismaTransactionManager(ps);
    const auditEvents: Array<Record<string, unknown>> = [];
    const audit = {
      recordHrAdministrationEvent: async (evt: Record<string, unknown>) => {
        auditEvents.push(evt);
      },
    } as never;

    const handlerA = new UpdateHrAreaFunctionsHandler(buildHrAccess(companyA, branchA), areaRepo, txManager, audit);
    const updated = await handlerA.execute(
      new UpdateHrAreaFunctionsCommand(UID_A, companyA, branchA, 'OPERACIONES', 'Supervisar entregas y flota de la sede.'),
    );
    expect(updated.code).toBe('OPERACIONES');
    expect(updated.permanentFunctions).toBe('Supervisar entregas y flota de la sede.');
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]).toMatchObject({
      action: 'HR_AREA_FUNCTIONS_UPDATED',
      entityType: 'hr_area',
      entityId: `${companyA}:OPERACIONES`,
    });

    const areasA = await areaRepo.listActive(companyA);
    const areasB = await areaRepo.listActive(companyB);
    expect(areasA.find((a) => a.code === 'OPERACIONES')?.permanentFunctions).toBe('Supervisar entregas y flota de la sede.');
    expect(areasB.find((a) => a.code === 'OPERACIONES')?.permanentFunctions).toBeNull();
  }, 60000);
});
