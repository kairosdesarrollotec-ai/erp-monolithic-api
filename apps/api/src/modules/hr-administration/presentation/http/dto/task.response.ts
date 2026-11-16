import { calendarDateToString } from '../../../../../common/time/lima-time';
import { TaskRecord, TaskStepRecord } from '../../../application/ports/task-repository.port';

export interface EmployeeTaskStepResponse {
  id: string;
  taskId: string;
  text: string;
  position: number;
  isDone: boolean;
  doneAt: string | null;
  doneBy: string | null;
  createdAt: string;
}

export interface EmployeeTaskResponse {
  id: string;
  companyId: string;
  branchId: string;
  employeeId: string;
  title: string;
  status: 'PENDIENTE' | 'HECHO';
  dueDateLima: string | null;
  isOverdue: boolean;
  overdueNotifiedAt: string | null;
  closedAt: string | null;
  progress: string;
  totalSteps: number;
  completedSteps: number;
  createdBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  steps: EmployeeTaskStepResponse[];
}

export function toTaskStepResponse(step: TaskStepRecord): EmployeeTaskStepResponse {
  return {
    id: step.id,
    taskId: step.taskId,
    text: step.text,
    position: step.position,
    isDone: step.doneAt !== null,
    doneAt: step.doneAt ? step.doneAt.toISOString() : null,
    doneBy: step.doneBy,
    createdAt: step.createdAt.toISOString(),
  };
}

export function toTaskResponse(task: TaskRecord): EmployeeTaskResponse {
  return {
    id: task.id,
    companyId: task.operatingCompanyId,
    branchId: task.branchId,
    employeeId: task.employeeId,
    title: task.title,
    status: task.status,
    dueDateLima: task.dueDateLima ? calendarDateToString(task.dueDateLima) : null,
    isOverdue: task.isOverdue,
    overdueNotifiedAt: task.overdueNotifiedAt ? task.overdueNotifiedAt.toISOString() : null,
    closedAt: task.closedAt ? task.closedAt.toISOString() : null,
    progress: task.progress,
    totalSteps: task.totalSteps,
    completedSteps: task.completedSteps,
    createdBy: task.createdBy,
    version: task.version,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    steps: task.steps.map(toTaskStepResponse),
  };
}
