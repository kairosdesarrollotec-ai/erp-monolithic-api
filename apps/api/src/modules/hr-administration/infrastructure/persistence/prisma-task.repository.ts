import { Injectable } from '@nestjs/common';
import type { EmployeeTask, EmployeeTaskStep, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  calendarDateToString,
  limaDateEndToUtc,
} from '../../../../common/time/lima-time';
import {
  CompleteStepInput,
  CreateTaskInput,
  EditTaskInput,
  ListTasksFilter,
  OverdueTask,
  TaskRecord,
  TaskRepositoryPort,
  TaskStepRecord,
} from '../../application/ports/task-repository.port';
import {
  TaskNotFoundError,
  TaskStepNotFoundError,
  TaskStepsRequiredError,
  TaskVersionConflictError,
} from '../../domain/task-errors';

type FullTaskPrisma = EmployeeTask & { steps: EmployeeTaskStep[] };

@Injectable()
export class PrismaTaskRepository extends TaskRepositoryPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  private mapStep(s: EmployeeTaskStep): TaskStepRecord {
    return {
      id: s.id,
      taskId: s.taskId,
      text: s.text,
      doneAt: s.doneAt,
      doneBy: s.doneBy,
      position: s.position,
      createdAt: s.createdAt,
    };
  }

  private mapTask(task: FullTaskPrisma, now: Date = new Date()): TaskRecord {
    const sortedSteps = [...task.steps].sort((a, b) => a.position - b.position);
    const totalSteps = sortedSteps.length;
    const completedSteps = sortedSteps.filter((s) => s.doneAt !== null).length;
    const progress = `${completedSteps} de ${totalSteps}`;

    let isOverdue = false;
    if (task.status === 'PENDIENTE' && task.dueDateLima !== null) {
      const endOfDueDayUtc = limaDateEndToUtc(calendarDateToString(task.dueDateLima));
      isOverdue = now.getTime() > endOfDueDayUtc.getTime();
    }

    return {
      id: task.id,
      organizationId: task.organizationId,
      operatingCompanyId: task.operatingCompanyId,
      branchId: task.branchId,
      employeeId: task.employeeId,
      title: task.title,
      status: task.status,
      dueDateLima: task.dueDateLima,
      overdueNotifiedAt: task.overdueNotifiedAt,
      closedAt: task.closedAt,
      createdBy: task.createdBy,
      version: task.version,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      steps: sortedSteps.map(this.mapStep),
      totalSteps,
      completedSteps,
      progress,
      isOverdue,
    };
  }

  async create(input: CreateTaskInput, tx?: Prisma.TransactionClient): Promise<TaskRecord> {
    const client = tx ?? this.prisma;
    const created = await client.employeeTask.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        branchId: input.branchId,
        employeeId: input.employeeId,
        title: input.title,
        dueDateLima: input.dueDateLima ?? null,
        createdBy: input.createdBy,
        version: 1,
        createdAt: input.now,
        updatedAt: input.now,
        steps: {
          create: input.steps.map((s) => ({
            text: s.text,
            position: s.position,
            createdAt: input.now,
          })),
        },
      },
      include: { steps: true },
    });
    return this.mapTask(created, input.now);
  }

  async findById(
    id: string,
    scope?: { organizationId: string; operatingCompanyId: string; branchId: string },
    tx?: Prisma.TransactionClient,
  ): Promise<TaskRecord | null> {
    const client = tx ?? this.prisma;
    const task = await client.employeeTask.findFirst({
      where: {
        id,
        ...(scope ? {
          organizationId: scope.organizationId,
          operatingCompanyId: scope.operatingCompanyId,
          branchId: scope.branchId,
        } : {}),
      },
      include: { steps: true },
    });
    return task ? this.mapTask(task) : null;
  }

  async list(filter: ListTasksFilter, tx?: Prisma.TransactionClient): Promise<TaskRecord[]> {
    const client = tx ?? this.prisma;
    const now = new Date();

    const tasks = await client.employeeTask.findMany({
      where: {
        organizationId: filter.organizationId,
        operatingCompanyId: filter.operatingCompanyId,
        branchId: filter.branchId,
        ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.overdue !== undefined
          ? filter.overdue
            ? {
                status: 'PENDIENTE',
                dueDateLima: { not: null },
              }
            : {}
          : {}),
      },
      include: { steps: true },
      orderBy: { createdAt: 'desc' },
    });

    const mapped = tasks.map((t) => this.mapTask(t, now));
    if (filter.overdue === true) {
      return mapped.filter((t) => t.isOverdue);
    }
    if (filter.overdue === false) {
      return mapped.filter((t) => !t.isOverdue);
    }
    return mapped;
  }

  async completeStep(input: CompleteStepInput, tx?: Prisma.TransactionClient): Promise<TaskRecord> {
    const client = tx ?? this.prisma;
    const task = await client.employeeTask.findUnique({
      where: { id: input.taskId },
      include: { steps: true },
    });
    if (!task) {
      throw new TaskNotFoundError(input.taskId);
    }

    if (input.expectedVersion !== undefined && task.version !== input.expectedVersion) {
      throw new TaskVersionConflictError(input.expectedVersion, task.version);
    }

    const step = task.steps.find((s) => s.id === input.stepId);
    if (!step) {
      throw new TaskStepNotFoundError(input.stepId);
    }

    // Actualiza el paso
    await client.employeeTaskStep.update({
      where: { id: input.stepId },
      data: {
        doneAt: input.done ? input.now : null,
        doneBy: input.done ? input.doneBy : null,
      },
    });

    // Recalcular estado de la tarea
    const allSteps = await client.employeeTaskStep.findMany({
      where: { taskId: task.id },
    });

    const totalSteps = allSteps.length;
    const completedSteps = allSteps.filter((s) => s.doneAt !== null).length;
    const allDone = totalSteps > 0 && completedSteps === totalSteps;

    const newStatus = allDone ? 'HECHO' : 'PENDIENTE';
    const newClosedAt = allDone ? input.now : null;

    const updated = await client.employeeTask.update({
      where: { id: task.id },
      data: {
        status: newStatus,
        closedAt: newClosedAt,
        version: { increment: 1 },
        updatedAt: input.now,
      },
      include: { steps: true },
    });

    return this.mapTask(updated, input.now);
  }

  async edit(input: EditTaskInput, tx?: Prisma.TransactionClient): Promise<TaskRecord> {
    const client = tx ?? this.prisma;
    const task = await client.employeeTask.findUnique({
      where: { id: input.taskId },
      include: { steps: true },
    });
    if (!task) {
      throw new TaskNotFoundError(input.taskId);
    }

    if (input.expectedVersion !== undefined && task.version !== input.expectedVersion) {
      throw new TaskVersionConflictError(input.expectedVersion, task.version);
    }

    const removeSet = new Set(input.stepsToRemove ?? []);
    const survivingCount = task.steps.filter((s) => !removeSet.has(s.id)).length;
    const addedCount = input.stepsToAdd?.length ?? 0;
    if (survivingCount + addedCount < 1) {
      throw new TaskStepsRequiredError();
    }

    // Manejo de fecha límite y reseteo de aviso si se mueve a futuro (Caso límite 3)
    let newDueDate = task.dueDateLima;
    let newOverdueNotifiedAt = task.overdueNotifiedAt;

    if (input.dueDateLima !== undefined) {
      newDueDate = input.dueDateLima;
      if (newDueDate === null) {
        newOverdueNotifiedAt = null;
      } else {
        const newEndUtc = limaDateEndToUtc(calendarDateToString(newDueDate));
        if (newEndUtc.getTime() >= input.now.getTime()) {
          // Se movió a una fecha futura: permite nuevo aviso
          newOverdueNotifiedAt = null;
        }
      }
    }

    // Eliminar pasos solicitados
    if (input.stepsToRemove && input.stepsToRemove.length > 0) {
      await client.employeeTaskStep.deleteMany({
        where: {
          taskId: task.id,
          id: { in: input.stepsToRemove },
        },
      });
    }

    // Actualizar pasos existentes
    if (input.stepsToUpdate && input.stepsToUpdate.length > 0) {
      for (const stepUpdate of input.stepsToUpdate) {
        await client.employeeTaskStep.update({
          where: { id: stepUpdate.id },
          data: {
            ...(stepUpdate.text !== undefined ? { text: stepUpdate.text } : {}),
            ...(stepUpdate.position !== undefined ? { position: stepUpdate.position } : {}),
            ...(stepUpdate.isDone !== undefined
              ? {
                  doneAt: stepUpdate.isDone ? input.now : null,
                  doneBy: stepUpdate.isDone ? stepUpdate.doneBy : null,
                }
              : {}),
          },
        });
      }
    }

    // Agregar nuevos pasos
    if (input.stepsToAdd && input.stepsToAdd.length > 0) {
      await client.employeeTaskStep.createMany({
        data: input.stepsToAdd.map((s) => ({
          taskId: task.id,
          text: s.text,
          position: s.position,
          createdAt: input.now,
        })),
      });
    }

    // Recalcular estado de la tarea (Caso límite 2: si se agrega paso o desmarca en tarea HECHO -> vuelve a PENDIENTE)
    const remainingSteps = await client.employeeTaskStep.findMany({
      where: { taskId: task.id },
    });
    const totalSteps = remainingSteps.length;
    const completedSteps = remainingSteps.filter((s) => s.doneAt !== null).length;
    const allDone = totalSteps > 0 && completedSteps === totalSteps;

    const newStatus = allDone ? 'HECHO' : 'PENDIENTE';
    const newClosedAt = allDone ? (task.closedAt ?? input.now) : null;

    const updated = await client.employeeTask.update({
      where: { id: task.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        dueDateLima: newDueDate,
        overdueNotifiedAt: newOverdueNotifiedAt,
        status: newStatus,
        closedAt: newClosedAt,
        version: { increment: 1 },
        updatedAt: input.now,
      },
      include: { steps: true },
    });

    return this.mapTask(updated, input.now);
  }

  async delete(id: string, expectedVersion?: number, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    const task = await client.employeeTask.findUnique({ where: { id } });
    if (!task) {
      throw new TaskNotFoundError(id);
    }
    if (expectedVersion !== undefined && task.version !== expectedVersion) {
      throw new TaskVersionConflictError(expectedVersion, task.version);
    }
    await client.employeeTask.delete({ where: { id } });
  }

  async markOverdueNotified(taskId: string, now: Date, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma;
    await client.employeeTask.update({
      where: { id: taskId },
      data: { overdueNotifiedAt: now },
    });
  }

  async findOverduePendingNotification(nowUtc: Date, tx?: Prisma.TransactionClient): Promise<OverdueTask[]> {
    const client = tx ?? this.prisma;
    const candidates = await client.employeeTask.findMany({
      where: {
        status: 'PENDIENTE',
        dueDateLima: { not: null },
        overdueNotifiedAt: null,
      },
      include: {
        employee: {
          select: { firebaseUid: true },
        },
      },
    });

    const overdue: OverdueTask[] = [];
    for (const task of candidates) {
      if (!task.dueDateLima) continue;
      const endOfDueDayUtc = limaDateEndToUtc(calendarDateToString(task.dueDateLima));
      if (nowUtc.getTime() > endOfDueDayUtc.getTime()) {
        overdue.push({
          id: task.id,
          title: task.title,
          employeeId: task.employeeId,
          recipientFirebaseUid: task.employee?.firebaseUid ?? null,
          organizationId: task.organizationId,
          operatingCompanyId: task.operatingCompanyId,
          branchId: task.branchId,
          dueDateLima: task.dueDateLima,
        });
      }
    }
    return overdue;
  }
}
