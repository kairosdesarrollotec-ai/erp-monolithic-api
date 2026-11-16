import type { Prisma } from '@prisma/client';

export interface TaskStepRecord {
  id: string;
  taskId: string;
  text: string;
  doneAt: Date | null;
  doneBy: string | null;
  position: number;
  createdAt: Date;
}

export interface TaskRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  employeeId: string;
  title: string;
  status: 'PENDIENTE' | 'HECHO';
  dueDateLima: Date | null;
  overdueNotifiedAt: Date | null;
  closedAt: Date | null;
  createdBy: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  steps: TaskStepRecord[];
  totalSteps: number;
  completedSteps: number;
  progress: string;
  isOverdue: boolean;
}

export interface CreateTaskInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  employeeId: string;
  title: string;
  dueDateLima?: Date;
  createdBy: string;
  steps: { text: string; position: number }[];
  now: Date;
}

export interface CompleteStepInput {
  taskId: string;
  stepId: string;
  done: boolean;
  doneBy: string;
  expectedVersion?: number;
  now: Date;
}

export interface EditTaskInput {
  taskId: string;
  expectedVersion?: number;
  title?: string;
  dueDateLima?: Date | null;
  stepsToAdd?: { text: string; position: number }[];
  stepsToRemove?: string[];
  stepsToUpdate?: { id: string; text?: string; position?: number; isDone?: boolean; doneBy?: string }[];
  now: Date;
}

export interface ListTasksFilter {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  employeeId?: string;
  status?: 'PENDIENTE' | 'HECHO';
  overdue?: boolean;
}

export interface OverdueTask {
  id: string;
  title: string;
  employeeId: string;
  recipientFirebaseUid: string | null;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  dueDateLima: Date;
}

export abstract class TaskRepositoryPort {
  abstract create(input: CreateTaskInput, tx?: Prisma.TransactionClient): Promise<TaskRecord>;
  abstract findById(
    id: string,
    scope?: { organizationId: string; operatingCompanyId: string; branchId: string },
    tx?: Prisma.TransactionClient,
  ): Promise<TaskRecord | null>;
  abstract list(filter: ListTasksFilter, tx?: Prisma.TransactionClient): Promise<TaskRecord[]>;
  abstract completeStep(input: CompleteStepInput, tx?: Prisma.TransactionClient): Promise<TaskRecord>;
  abstract edit(input: EditTaskInput, tx?: Prisma.TransactionClient): Promise<TaskRecord>;
  abstract delete(id: string, expectedVersion?: number, tx?: Prisma.TransactionClient): Promise<void>;
  abstract markOverdueNotified(taskId: string, now: Date, tx?: Prisma.TransactionClient): Promise<void>;
  abstract findOverduePendingNotification(nowUtc: Date, tx?: Prisma.TransactionClient): Promise<OverdueTask[]>;
}
