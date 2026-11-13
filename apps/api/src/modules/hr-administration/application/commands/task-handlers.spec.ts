import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  BRANCH_ID,
  COMPANY_ID,
  FixedClock,
  ORG_ID,
  buildAudit,
  buildEmployee,
  buildMatrixAuth,
  buildTransactionManager,
  buildWorkContext,
} from '../../testing/hr-administration-test-fixtures';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import type { WorkerRole } from '../../../users/domain/worker-role';
import { testRole } from '../../../users/testing/role-fixtures';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import type { EmployeeRepositoryPort } from '../ports/employee-repository.port';
import {
  CompleteStepInput,
  CreateTaskInput,
  EditTaskInput,
  ListTasksFilter,
  OverdueTask,
  TaskRecord,
  TaskRepositoryPort,
  TaskStepRecord,
} from '../ports/task-repository.port';
import {
  TaskNotificationPort,
  TaskOverdueNotificationInput,
} from '../ports/task-notification.port';
import {
  TaskCannotAccessOthersError,
  TaskDueDateGerenciaOnlyError,
  TaskDueDateInvalidError,
  TaskNotFoundError,
  TaskStepsRequiredError,
  TaskTitleRequiredError,
  TaskUncompleteStepGerenciaOnlyError,
  TaskVersionConflictError,
} from '../../domain/task-errors';
import { CreateTaskCommand } from './create-task.command';
import { CreateTaskHandler } from './create-task.handler';
import { CompleteTaskStepCommand } from './complete-task-step.command';
import { CompleteTaskStepHandler } from './complete-task-step.handler';
import { EditTaskCommand } from './edit-task.command';
import { EditTaskHandler } from './edit-task.handler';
import { DeleteTaskCommand } from './delete-task.command';
import { DeleteTaskHandler } from './delete-task.handler';
import { NotifyOverdueTasksHandler } from './notify-overdue-tasks.handler';
import { ListTasksQuery } from '../queries/list-tasks.query';
import { ListTasksHandler } from '../queries/list-tasks.handler';
import { GetTaskQuery } from '../queries/get-task.query';
import { GetTaskHandler } from '../queries/get-task.handler';
import { calendarDateToString, limaDateEndToUtc, limaDateStartToUtc } from '../../../../common/time/lima-time';

/** Implementación en memoria del repositorio de tareas para pruebas unitarias rápidas y fidedignas */
class InMemoryTaskRepository extends TaskRepositoryPort {
  public tasks: TaskRecord[] = [];

  private mapComputed(task: TaskRecord, now: Date = new Date()): TaskRecord {
    const totalSteps = task.steps.length;
    const completedSteps = task.steps.filter((s) => s.doneAt !== null).length;
    const progress = `${completedSteps} de ${totalSteps}`;
    let isOverdue = false;
    if (task.status === 'PENDIENTE' && task.dueDateLima !== null) {
      const endOfDueDayUtc = limaDateEndToUtc(calendarDateToString(task.dueDateLima));
      isOverdue = now.getTime() > endOfDueDayUtc.getTime();
    }
    return {
      ...task,
      totalSteps,
      completedSteps,
      progress,
      isOverdue,
    };
  }

  async create(input: CreateTaskInput): Promise<TaskRecord> {
    const id = `task-${this.tasks.length + 1}`;
    const steps: TaskStepRecord[] = input.steps.map((s, idx) => ({
      id: `step-${id}-${idx + 1}`,
      taskId: id,
      text: s.text,
      doneAt: null,
      doneBy: null,
      position: s.position,
      createdAt: input.now,
    }));
    const record: TaskRecord = this.mapComputed(
      {
        id,
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        branchId: input.branchId,
        employeeId: input.employeeId,
        title: input.title,
        status: 'PENDIENTE',
        dueDateLima: input.dueDateLima ?? null,
        overdueNotifiedAt: null,
        closedAt: null,
        createdBy: input.createdBy,
        version: 1,
        createdAt: input.now,
        updatedAt: input.now,
        steps,
        totalSteps: steps.length,
        completedSteps: 0,
        progress: `0 de ${steps.length}`,
        isOverdue: false,
      },
      input.now,
    );
    this.tasks.push(record);
    return record;
  }

  async findById(
    id: string,
    scope?: { organizationId: string; operatingCompanyId: string; branchId: string },
  ): Promise<TaskRecord | null> {
    const found = this.tasks.find((t) => {
      if (t.id !== id) return false;
      if (scope) {
        if (
          t.organizationId !== scope.organizationId ||
          t.operatingCompanyId !== scope.operatingCompanyId ||
          t.branchId !== scope.branchId
        ) {
          return false;
        }
      }
      return true;
    });
    return found ? this.mapComputed(found) : null;
  }

  async list(filter: ListTasksFilter): Promise<TaskRecord[]> {
    const now = new Date();
    return this.tasks
      .filter((t) => {
        if (t.organizationId !== filter.organizationId) return false;
        if (t.operatingCompanyId !== filter.operatingCompanyId) return false;
        if (t.branchId !== filter.branchId) return false;
        if (filter.employeeId && t.employeeId !== filter.employeeId) return false;
        if (filter.status && t.status !== filter.status) return false;
        return true;
      })
      .map((t) => this.mapComputed(t, now))
      .filter((t) => {
        if (filter.overdue !== undefined) {
          return filter.overdue ? t.isOverdue : !t.isOverdue;
        }
        return true;
      });
  }

  async completeStep(input: CompleteStepInput): Promise<TaskRecord> {
    const task = this.tasks.find((t) => t.id === input.taskId);
    if (!task) throw new TaskNotFoundError(input.taskId);
    if (input.expectedVersion !== undefined && task.version !== input.expectedVersion) {
      throw new TaskVersionConflictError(input.expectedVersion, task.version);
    }
    const step = task.steps.find((s) => s.id === input.stepId);
    if (!step) throw new Error('Paso no encontrado');

    step.doneAt = input.done ? input.now : null;
    step.doneBy = input.done ? input.doneBy : null;

    const total = task.steps.length;
    const completed = task.steps.filter((s) => s.doneAt !== null).length;
    const allDone = total > 0 && completed === total;

    task.status = allDone ? 'HECHO' : 'PENDIENTE';
    task.closedAt = allDone ? input.now : null;
    task.version += 1;
    task.updatedAt = input.now;

    const updated = this.mapComputed(task, input.now);
    const idx = this.tasks.findIndex((t) => t.id === task.id);
    this.tasks[idx] = updated;
    return updated;
  }

  async edit(input: EditTaskInput): Promise<TaskRecord> {
    const task = this.tasks.find((t) => t.id === input.taskId);
    if (!task) throw new TaskNotFoundError(input.taskId);
    if (input.expectedVersion !== undefined && task.version !== input.expectedVersion) {
      throw new TaskVersionConflictError(input.expectedVersion, task.version);
    }

    const removeSet = new Set(input.stepsToRemove ?? []);
    const survivingCount = task.steps.filter((s) => !removeSet.has(s.id)).length;
    const addedCount = input.stepsToAdd?.length ?? 0;
    if (survivingCount + addedCount < 1) {
      throw new TaskStepsRequiredError();
    }

    if (input.title !== undefined) {
      task.title = input.title;
    }

    if (input.dueDateLima !== undefined) {
      task.dueDateLima = input.dueDateLima;
      if (task.dueDateLima === null) {
        task.overdueNotifiedAt = null;
      } else {
        const endUtc = limaDateEndToUtc(calendarDateToString(task.dueDateLima));
        if (endUtc.getTime() >= input.now.getTime()) {
          task.overdueNotifiedAt = null; // Caso límite 3: resetea aviso si se mueve a futuro
        }
      }
    }

    if (input.stepsToRemove && input.stepsToRemove.length > 0) {
      task.steps = task.steps.filter((s) => !input.stepsToRemove!.includes(s.id));
    }

    if (input.stepsToUpdate && input.stepsToUpdate.length > 0) {
      for (const upd of input.stepsToUpdate) {
        const step = task.steps.find((s) => s.id === upd.id);
        if (step) {
          if (upd.text !== undefined) step.text = upd.text;
          if (upd.position !== undefined) step.position = upd.position;
          if (upd.isDone !== undefined) {
            step.doneAt = upd.isDone ? input.now : null;
            step.doneBy = upd.isDone ? upd.doneBy ?? 'editor' : null;
          }
        }
      }
    }

    if (input.stepsToAdd && input.stepsToAdd.length > 0) {
      for (const add of input.stepsToAdd) {
        task.steps.push({
          id: `step-${task.id}-${task.steps.length + 1}`,
          taskId: task.id,
          text: add.text,
          doneAt: null,
          doneBy: null,
          position: add.position,
          createdAt: input.now,
        });
      }
    }

    // Caso límite 2: si se añade paso o se desmarca en HECHO -> vuelve a PENDIENTE
    const total = task.steps.length;
    const completed = task.steps.filter((s) => s.doneAt !== null).length;
    const allDone = total > 0 && completed === total;
    task.status = allDone ? 'HECHO' : 'PENDIENTE';
    task.closedAt = allDone ? task.closedAt ?? input.now : null;
    task.version += 1;
    task.updatedAt = input.now;

    const updated = this.mapComputed(task, input.now);
    const idx = this.tasks.findIndex((t) => t.id === task.id);
    this.tasks[idx] = updated;
    return updated;
  }

  async delete(id: string, expectedVersion?: number): Promise<void> {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) throw new TaskNotFoundError(id);
    if (expectedVersion !== undefined && task.version !== expectedVersion) {
      throw new TaskVersionConflictError(expectedVersion, task.version);
    }
    this.tasks = this.tasks.filter((t) => t.id !== id);
  }

  async markOverdueNotified(taskId: string, now: Date): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (task) {
      task.overdueNotifiedAt = now;
    }
  }

  async findOverduePendingNotification(nowUtc: Date): Promise<OverdueTask[]> {
    return this.tasks
      .filter((t) => {
        if (t.status !== 'PENDIENTE') return false;
        if (!t.dueDateLima) return false;
        if (t.overdueNotifiedAt !== null) return false;
        const endUtc = limaDateEndToUtc(calendarDateToString(t.dueDateLima));
        return nowUtc.getTime() > endUtc.getTime();
      })
      .map((t) => ({
        id: t.id,
        title: t.title,
        employeeId: t.employeeId,
        recipientFirebaseUid: 'uid-colaborador-1',
        organizationId: t.organizationId,
        operatingCompanyId: t.operatingCompanyId,
        branchId: t.branchId,
        dueDateLima: t.dueDateLima!,
      }));
  }
}

class InMemoryTaskNotification extends TaskNotificationPort {
  public notifications: TaskOverdueNotificationInput[] = [];

  async notifyOverdue(input: TaskOverdueNotificationInput): Promise<boolean> {
    const dueStr = calendarDateToString(input.dueDateLima);
    const exists = this.notifications.some(
      (n) => n.taskId === input.taskId && calendarDateToString(n.dueDateLima) === dueStr,
    );
    if (exists) return false;
    this.notifications.push(input);
    return true;
  }
}

class AdvanceableClock extends FixedClock {
  advanceHours(hours: number): void {
    this.set(new Date(this.now().getTime() + hours * 3600 * 1000));
  }
}

type Role = 'GERENCIA' | 'RRHH' | 'ADMINISTRACION' | 'CAMPO';

function setup(role: Role = 'CAMPO', _userUid: string = 'uid-colaborador-1') {
  const workContextMock = {
    authorize: jest.fn().mockImplementation(
      async (target?: { organizationId?: string; operatingCompanyId?: string; branchId?: string }) => ({
        organizationId: target?.organizationId ?? ORG_ID,
        companyId: target?.operatingCompanyId ?? COMPANY_ID,
        branchId: target?.branchId ?? BRANCH_ID,
        ...testRole(role as WorkerRole),
      }),
    ),
  } as unknown as jest.Mocked<WorkContextAuthorizationService>;
  const access = new HrAdministrationAccessService(workContextMock, buildMatrixAuth());
  const tm = buildTransactionManager();
  const clock = new AdvanceableClock(new Date('2026-11-13T10:00:00-05:00')); // Viernes 13 nov 2026 Lima
  const audit = buildAudit();
  const taskRepo = new InMemoryTaskRepository();
  const notification = new InMemoryTaskNotification();

  const employeeColaborador = buildEmployee({
    id: 'emp-colaborador-1',
    firebaseUid: 'uid-colaborador-1',
    fullName: 'Juan Colaborador',
  });

  const employeeOtro = buildEmployee({
    id: 'emp-otro-2',
    firebaseUid: 'uid-otro-2',
    fullName: 'Pedro Otro',
  });

  const employeeGerente = buildEmployee({
    id: 'emp-gerente-3',
    firebaseUid: 'uid-gerente-3',
    fullName: 'María Gerente',
  });

  const employeeRepo = {
    findById: jest.fn().mockImplementation(async (id: string) => {
      if (id === employeeColaborador.id) return employeeColaborador;
      if (id === employeeOtro.id) return employeeOtro;
      if (id === employeeGerente.id) return employeeGerente;
      return null;
    }),
    findByFirebaseUid: jest.fn().mockImplementation(async (companyId: string, uid: string) => {
      if (companyId !== COMPANY_ID) return null;
      if (uid === employeeColaborador.firebaseUid) return employeeColaborador;
      if (uid === employeeOtro.firebaseUid) return employeeOtro;
      if (uid === employeeGerente.firebaseUid) return employeeGerente;
      return null;
    }),
  } as unknown as jest.Mocked<EmployeeRepositoryPort>;

  const createHandler = new CreateTaskHandler(access, taskRepo, employeeRepo, tm, clock, audit);
  const completeHandler = new CompleteTaskStepHandler(access, taskRepo, employeeRepo, tm, clock, audit);
  const editHandler = new EditTaskHandler(access, taskRepo, tm, clock, audit);
  const deleteHandler = new DeleteTaskHandler(access, taskRepo, tm, audit);
  const notifyOverdueHandler = new NotifyOverdueTasksHandler(taskRepo, notification, tm, clock, audit);
  const listHandler = new ListTasksHandler(access, taskRepo, employeeRepo);
  const getHandler = new GetTaskHandler(access, taskRepo, employeeRepo);

  return {
    access,
    tm,
    clock,
    audit,
    taskRepo,
    notification,
    employeeRepo,
    createHandler,
    completeHandler,
    editHandler,
    deleteHandler,
    notifyOverdueHandler,
    listHandler,
    getHandler,
    employeeColaborador,
    employeeOtro,
    employeeGerente,
  };
}

describe('REQ-VR-17: Pendientes con checklist en Personal (ADP)', () => {
  describe('Escenarios de Aceptación SC-ADP-PROP-01 a SC-ADP-PROP-10', () => {
    it('SC-ADP-PROP-01: Colaborador crea un pendiente con pasos y lo ve con avance 0 de N', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');
      const cmd = new CreateTaskCommand(
        'uid-colaborador-1',
        COMPANY_ID,
        BRANCH_ID,
        s.employeeColaborador.id,
        'Revisión de botiquín del vehículo',
        ['Inspeccionar fecha de vencimiento', 'Reponer gasas', 'Firmar acta'],
      );
      const created = await s.createHandler.execute(cmd);

      expect(created.id).toBeDefined();
      expect(created.title).toBe('Revisión de botiquín del vehículo');
      expect(created.status).toBe('PENDIENTE');
      expect(created.totalSteps).toBe(3);
      expect(created.completedSteps).toBe(0);
      expect(created.progress).toBe('0 de 3');
      expect(created.steps).toHaveLength(3);

      const list = await s.listHandler.execute(
        new ListTasksQuery('uid-colaborador-1', COMPANY_ID, BRANCH_ID, s.employeeColaborador.id),
      );
      expect(list).toHaveLength(1);
      expect(list[0].progress).toBe('0 de 3');
      expect(s.audit.recordHrAdministrationEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TASK_CREATED',
          entityType: 'employee_task',
        }),
        expect.anything(),
      );
    });

    it('SC-ADP-PROP-02: Colaborador marca 3 de 4 pasos -> ve avance 3 de 4 y registra quién y cuándo', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');
      const created = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Inspección de 4 pasos',
        createdBy: 'uid-colaborador-1',
        steps: [
          { text: 'Paso 1', position: 1 },
          { text: 'Paso 2', position: 2 },
          { text: 'Paso 3', position: 3 },
          { text: 'Paso 4', position: 4 },
        ],
        now: s.clock.now(),
      });

      // Marca paso 1, 2 y 3
      await s.completeHandler.execute(
        new CompleteTaskStepCommand(created.id, created.steps[0].id, true, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
      );
      await s.completeHandler.execute(
        new CompleteTaskStepCommand(created.id, created.steps[1].id, true, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
      );
      const step3Result = await s.completeHandler.execute(
        new CompleteTaskStepCommand(created.id, created.steps[2].id, true, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
      );

      expect(step3Result.completedSteps).toBe(3);
      expect(step3Result.totalSteps).toBe(4);
      expect(step3Result.progress).toBe('3 de 4');
      expect(step3Result.status).toBe('PENDIENTE');

      const step1 = step3Result.steps.find((st) => st.id === created.steps[0].id);
      expect(step1?.doneAt).not.toBeNull();
      expect(step1?.doneBy).toBe('uid-colaborador-1');

      const step4 = step3Result.steps.find((st) => st.id === created.steps[3].id);
      expect(step4?.doneAt).toBeNull();
      expect(step4?.doneBy).toBeNull();

      expect(s.audit.recordHrAdministrationEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TASK_STEP_COMPLETED',
          actorUserId: 'uid-colaborador-1',
        }),
        expect.anything(),
      );
    });

    it('SC-ADP-PROP-03: Todos los pasos marcados -> pendiente pasa a «hecho» automáticamente', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');
      const created = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Verificación breve',
        createdBy: 'uid-colaborador-1',
        steps: [
          { text: 'Único paso', position: 1 },
        ],
        now: s.clock.now(),
      });

      const finished = await s.completeHandler.execute(
        new CompleteTaskStepCommand(created.id, created.steps[0].id, true, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
      );

      expect(finished.status).toBe('HECHO');
      expect(finished.completedSteps).toBe(1);
      expect(finished.totalSteps).toBe(1);
      expect(finished.progress).toBe('1 de 1');
      expect(finished.closedAt).not.toBeNull();
    });

    it('SC-ADP-PROP-04: Gerencia agrega pendiente a un colaborador con fecha límite -> se ve en lista y sigue avance', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      const cmd = new CreateTaskCommand(
        'uid-gerente-3',
        COMPANY_ID,
        BRANCH_ID,
        s.employeeColaborador.id,
        'Renovar examen médico ocupacional',
        ['Agendar cita en clínica', 'Asistir a examen', 'Entregar certificado'],
        '2026-11-20',
      );
      const created = await s.createHandler.execute(cmd);

      expect(created.employeeId).toBe(s.employeeColaborador.id);
      expect(created.dueDateLima).not.toBeNull();
      expect(calendarDateToString(created.dueDateLima!)).toBe('2026-11-20');
      expect(created.createdBy).toBe('uid-gerente-3');

      // Colaborador consulta sus pendientes y lo ve
      const colaboradorSetup = setup('CAMPO', 'uid-colaborador-1');
      colaboradorSetup.taskRepo.tasks = s.taskRepo.tasks;
      const listColab = await colaboradorSetup.listHandler.execute(
        new ListTasksQuery('uid-colaborador-1', COMPANY_ID, BRANCH_ID, s.employeeColaborador.id),
      );
      expect(listColab).toHaveLength(1);
      expect(listColab[0].title).toBe('Renovar examen médico ocupacional');
    });

    it('SC-ADP-PROP-05: Colaborador intenta poner fecha límite, editar o borrar -> 403', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');

      // Intentar poner fecha límite al crear
      await expect(
        s.createHandler.execute(
          new CreateTaskCommand(
            'uid-colaborador-1',
            COMPANY_ID,
            BRANCH_ID,
            s.employeeColaborador.id,
            'Tarea con fecha no permitida',
            ['Paso 1'],
            '2026-11-20',
          ),
        ),
      ).rejects.toThrow(TaskDueDateGerenciaOnlyError);

      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea propia',
        createdBy: 'uid-colaborador-1',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Intentar editar tarea
      await expect(
        s.editHandler.execute(
          new EditTaskCommand(task.id, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID, 1, 'Título cambiado'),
        ),
      ).rejects.toThrow(ForbiddenException);

      // Intentar borrar tarea
      await expect(
        s.deleteHandler.execute(
          new DeleteTaskCommand(task.id, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID, 1),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('SC-ADP-PROP-06: Pendiente vencido -> única notificación interna y no se repite al día siguiente', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      // Crear pendiente cuya fecha límite era ayer (2026-11-12)
      const pastDate = limaDateStartToUtc('2026-11-12');
      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Informe mensual vencido',
        dueDateLima: pastDate,
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso pendiente', position: 1 }],
        now: s.clock.now(),
      });

      // Ejecutar proceso programado de alertas
      const firstRun = await s.notifyOverdueHandler.execute();
      expect(firstRun.notified).toBe(1);
      expect(s.notification.notifications).toHaveLength(1);
      expect(s.notification.notifications[0].taskId).toBe(task.id);
      expect(s.notification.notifications[0].recipientFirebaseUid).toBe('uid-colaborador-1');

      // Simular que corre al día siguiente (reloj avanza 24 h)
      s.clock.advanceHours(24);
      const secondRun = await s.notifyOverdueHandler.execute();
      expect(secondRun.notified).toBe(0); // NO SE REPITE
      expect(s.notification.notifications).toHaveLength(1); // Mantiene exactamente 1 aviso
    });

    it('SC-ADP-PROP-07: Pendiente sin fecha límite -> nunca genera aviso de vencido', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea sin fecha límite',
        dueDateLima: undefined,
        createdBy: 'uid-colaborador-1',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Avanzar el reloj un mes
      s.clock.advanceHours(24 * 30);
      const runResult = await s.notifyOverdueHandler.execute();
      expect(runResult.checked).toBe(0);
      expect(runResult.notified).toBe(0);
      expect(s.notification.notifications).toHaveLength(0);
    });

    it('SC-ADP-PROP-08: Colaborador intenta ver los pendientes de otra persona -> 403', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');

      // Tarea que pertenece a Pedro Otro
      const taskOtro = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeOtro.id,
        title: 'Tarea de Pedro',
        createdBy: 'uid-otro-2',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Intentar ver lista de Pedro
      await expect(
        s.listHandler.execute(
          new ListTasksQuery('uid-colaborador-1', COMPANY_ID, BRANCH_ID, s.employeeOtro.id),
        ),
      ).rejects.toThrow(TaskCannotAccessOthersError);

      // Intentar ver detalle de la tarea de Pedro
      await expect(
        s.getHandler.execute(
          new GetTaskQuery(taskOtro.id, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
        ),
      ).rejects.toThrow(TaskCannotAccessOthersError);
    });

    it('SC-ADP-PROP-09: Gerencia ve avance de todos en equipo, filtra y puede editar o borrar', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');

      // Crear una tarea para Juan y otra para Pedro
      await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea Juan',
        createdBy: 'uid-colaborador-1',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      const taskPedro = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeOtro.id,
        title: 'Tarea Pedro',
        createdBy: 'uid-otro-2',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Gerencia ve todos los del equipo
      const teamTasks = await s.listHandler.execute(
        new ListTasksQuery('uid-gerente-3', COMPANY_ID, BRANCH_ID),
      );
      expect(teamTasks).toHaveLength(2);

      // Gerencia filtra por persona
      const filtered = await s.listHandler.execute(
        new ListTasksQuery('uid-gerente-3', COMPANY_ID, BRANCH_ID, s.employeeOtro.id),
      );
      expect(filtered).toHaveLength(1);
      expect(filtered[0].title).toBe('Tarea Pedro');

      // Gerencia edita la tarea de Pedro
      const edited = await s.editHandler.execute(
        new EditTaskCommand(
          taskPedro.id,
          'uid-gerente-3',
          COMPANY_ID,
          BRANCH_ID,
          1,
          'Tarea Pedro Corregida',
          '2026-11-25',
        ),
      );
      expect(edited.title).toBe('Tarea Pedro Corregida');
      expect(edited.version).toBe(2);

      // Gerencia borra la tarea de Pedro
      await s.deleteHandler.execute(
        new DeleteTaskCommand(taskPedro.id, 'uid-gerente-3', COMPANY_ID, BRANCH_ID, 2),
      );
      const afterDelete = await s.taskRepo.findById(taskPedro.id);
      expect(afterDelete).toBeNull();
    });

    it('SC-ADP-PROP-10: Usuario de otra empresa o sede nunca ve estos pendientes (aislamiento multiempresa)', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea en Ayacucho',
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Consultar con otra sede (BRANCH_ID_OTRA)
      const tasksOtraSede = await s.listHandler.execute(
        new ListTasksQuery('uid-gerente-3', COMPANY_ID, 'branch-otra-999'),
      );
      expect(tasksOtraSede).toHaveLength(0);
    });
  });

  describe('Casos Límite y Reglas de Negocio Específicas', () => {
    it('Caso límite 1: Desmarcar un paso solo lo puede hacer Gerencia', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');
      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea para desmarcar',
        createdBy: 'uid-colaborador-1',
        steps: [{ text: 'Paso marcado', position: 1 }],
        now: s.clock.now(),
      });

      // Colaborador marca el paso
      await s.completeHandler.execute(
        new CompleteTaskStepCommand(task.id, task.steps[0].id, true, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
      );

      // Colaborador intenta desmarcar -> 403
      await expect(
        s.completeHandler.execute(
          new CompleteTaskStepCommand(task.id, task.steps[0].id, false, 'uid-colaborador-1', COMPANY_ID, BRANCH_ID),
        ),
      ).rejects.toThrow(TaskUncompleteStepGerenciaOnlyError);

      // Gerencia desmarca el paso -> éxito
      const sGerencia = setup('GERENCIA', 'uid-gerente-3');
      sGerencia.taskRepo.tasks = s.taskRepo.tasks;
      const uncompleted = await sGerencia.completeHandler.execute(
        new CompleteTaskStepCommand(task.id, task.steps[0].id, false, 'uid-gerente-3', COMPANY_ID, BRANCH_ID),
      );
      expect(uncompleted.steps[0].doneAt).toBeNull();
      expect(uncompleted.status).toBe('PENDIENTE');
    });

    it('Caso límite 2: Gerencia agrega un paso a un pendiente ya «hecho» -> vuelve a «pendiente»', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea concluida',
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Completar paso -> pasa a HECHO
      const doneTask = await s.completeHandler.execute(
        new CompleteTaskStepCommand(task.id, task.steps[0].id, true, 'uid-gerente-3', COMPANY_ID, BRANCH_ID),
      );
      expect(doneTask.status).toBe('HECHO');
      expect(doneTask.version).toBe(2);

      // Gerencia agrega un segundo paso
      const reopened = await s.editHandler.execute(
        new EditTaskCommand(
          task.id,
          'uid-gerente-3',
          COMPANY_ID,
          BRANCH_ID,
          2,
          undefined,
          undefined,
          ['Nuevo paso adicional obligatorio'],
        ),
      );

      expect(reopened.status).toBe('PENDIENTE');
      expect(reopened.closedAt).toBeNull();
      expect(reopened.totalSteps).toBe(2);
      expect(reopened.completedSteps).toBe(1);
      expect(reopened.progress).toBe('1 de 2');
    });

    it('Caso límite 3: Gerencia mueve la fecha límite a futuro tras el aviso -> permite nuevo aviso', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      const pastDate = limaDateStartToUtc('2026-11-10');
      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea vencida y reprogramada',
        dueDateLima: pastDate,
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso pendiente', position: 1 }],
        now: s.clock.now(),
      });

      // Primer aviso generado
      await s.notifyOverdueHandler.execute();
      const afterNotified = await s.taskRepo.findById(task.id);
      expect(afterNotified?.overdueNotifiedAt).not.toBeNull();

      // Gerencia mueve la fecha a una fecha futura (ej. 2026-11-20)
      const futureDateString = '2026-11-20';
      await s.editHandler.execute(
        new EditTaskCommand(
          task.id,
          'uid-gerente-3',
          COMPANY_ID,
          BRANCH_ID,
          1,
          undefined,
          futureDateString,
        ),
      );

      const afterReprogram = await s.taskRepo.findById(task.id);
      expect(afterReprogram?.overdueNotifiedAt).toBeNull(); // Se reseteó para permitir nuevo aviso al vencer

      // Al volver a vencer (ej. 2026-11-21 Lima), emite un segundo aviso
      s.clock.set(new Date('2026-11-21T10:00:00-05:00'));
      const secondOverdueRun = await s.notifyOverdueHandler.execute();
      expect(secondOverdueRun.notified).toBe(1);
      expect(s.notification.notifications).toHaveLength(2);

      // Si se mueve a otra fecha PASADA (ej. 2026-11-08), NO resetea
      await s.taskRepo.markOverdueNotified(task.id, new Date('2026-11-10T00:00:00Z'));
      await s.editHandler.execute(
        new EditTaskCommand(
          task.id,
          'uid-gerente-3',
          COMPANY_ID,
          BRANCH_ID,
          afterReprogram!.version,
          undefined,
          '2026-11-08',
        ),
      );
      const afterPastChange = await s.taskRepo.findById(task.id);
      expect(afterPastChange?.overdueNotifiedAt).not.toBeNull(); // No se reseteó
    });

    it('Aislamiento de fallos en NotifyOverdueTasksHandler: si un pendiente falla, los demás se siguen notificando', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      const pastDate = limaDateStartToUtc('2026-11-10');
      const failingTask = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea que fallará al notificar',
        dueDateLima: pastDate,
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });
      const healthyTask = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea sana que sí debe notificarse',
        dueDateLima: pastDate,
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      const originalNotify = s.notification.notifyOverdue.bind(s.notification);
      jest.spyOn(s.notification, 'notifyOverdue').mockImplementation(async (input) => {
        if (input.taskId === failingTask.id) {
          throw new Error('Fallo simulado en notificación de tarea 1');
        }
        return originalNotify(input);
      });

      const result = await s.notifyOverdueHandler.execute();
      expect(result.checked).toBe(2);
      expect(result.notified).toBe(1);
      expect(s.notification.notifications).toHaveLength(1);
      expect(s.notification.notifications[0].taskId).toBe(healthyTask.id);
      const afterHealthy = await s.taskRepo.findById(healthyTask.id);
      expect(afterHealthy?.overdueNotifiedAt).not.toBeNull();
    });

    it('Edición que dejaría 0 pasos lanza TaskStepsRequiredError y no guarda nada', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea con 1 paso',
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Único paso', position: 1 }],
        now: s.clock.now(),
      });

      await expect(
        s.editHandler.execute(
          new EditTaskCommand(
            task.id,
            'uid-gerente-3',
            COMPANY_ID,
            BRANCH_ID,
            task.version,
            'Nuevo título que no debe guardarse',
            undefined,
            undefined,
            [task.steps[0].id],
          ),
        ),
      ).rejects.toThrow(TaskStepsRequiredError);

      const persisted = await s.taskRepo.findById(task.id);
      expect(persisted?.title).toBe('Tarea con 1 paso');
      expect(persisted?.steps).toHaveLength(1);
      expect(persisted?.version).toBe(1);
    });

    it('Fecha límite inválida lanza TaskDueDateInvalidError en crear y editar', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');

      await expect(
        s.createHandler.execute(
          new CreateTaskCommand(
            'uid-gerente-3',
            COMPANY_ID,
            BRANCH_ID,
            s.employeeColaborador.id,
            'Tarea con fecha inválida',
            ['Paso 1'],
            '13/11/2026',
          ),
        ),
      ).rejects.toThrow(TaskDueDateInvalidError);

      await expect(
        s.createHandler.execute(
          new CreateTaskCommand(
            'uid-gerente-3',
            COMPANY_ID,
            BRANCH_ID,
            s.employeeColaborador.id,
            'Tarea con fecha inexistente',
            ['Paso 1'],
            '2026-02-31',
          ),
        ),
      ).rejects.toThrow(TaskDueDateInvalidError);

      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea válida',
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      await expect(
        s.editHandler.execute(
          new EditTaskCommand(
            task.id,
            'uid-gerente-3',
            COMPANY_ID,
            BRANCH_ID,
            task.version,
            undefined,
            'no-es-fecha',
          ),
        ),
      ).rejects.toThrow(TaskDueDateInvalidError);
    });

    it('Control de concurrencia optimista con If-Match / versión', async () => {
      const s = setup('GERENCIA', 'uid-gerente-3');
      const task = await s.taskRepo.create({
        organizationId: ORG_ID,
        operatingCompanyId: COMPANY_ID,
        branchId: BRANCH_ID,
        employeeId: s.employeeColaborador.id,
        title: 'Tarea para test de versión',
        createdBy: 'uid-gerente-3',
        steps: [{ text: 'Paso 1', position: 1 }],
        now: s.clock.now(),
      });

      // Intentar editar con versión incorrecta (999) -> 409
      await expect(
        s.editHandler.execute(
          new EditTaskCommand(task.id, 'uid-gerente-3', COMPANY_ID, BRANCH_ID, 999, 'Título conflicto'),
        ),
      ).rejects.toThrow(TaskVersionConflictError);

      // Intentar marcar paso con versión incorrecta -> 409
      await expect(
        s.completeHandler.execute(
          new CompleteTaskStepCommand(
            task.id,
            task.steps[0].id,
            true,
            'uid-gerente-3',
            COMPANY_ID,
            BRANCH_ID,
            999,
          ),
        ),
      ).rejects.toThrow(TaskVersionConflictError);
    });

    it('Validaciones de título y pasos', async () => {
      const s = setup('CAMPO', 'uid-colaborador-1');

      // Título vacío
      await expect(
        s.createHandler.execute(
          new CreateTaskCommand('uid-colaborador-1', COMPANY_ID, BRANCH_ID, s.employeeColaborador.id, '', ['Paso 1']),
        ),
      ).rejects.toThrow(TaskTitleRequiredError);

      // Sin pasos
      await expect(
        s.createHandler.execute(
          new CreateTaskCommand('uid-colaborador-1', COMPANY_ID, BRANCH_ID, s.employeeColaborador.id, 'Tarea sin pasos', []),
        ),
      ).rejects.toThrow(TaskStepsRequiredError);
    });
  });
});
