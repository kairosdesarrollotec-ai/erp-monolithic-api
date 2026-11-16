import { Injectable } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { EmployeeRepositoryPort } from '../ports/employee-repository.port';
import { TaskRecord, TaskRepositoryPort } from '../ports/task-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import { EmployeeNotFoundError } from '../../domain/hr-administration-errors';
import {
  TaskNotFoundError,
  TaskStepNotFoundError,
  TaskUncompleteStepGerenciaOnlyError,
  TaskVersionConflictError,
} from '../../domain/task-errors';
import { CompleteTaskStepCommand } from './complete-task-step.command';

@Injectable()
export class CompleteTaskStepHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly tasks: TaskRepositoryPort,
    private readonly employees: EmployeeRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(command: CompleteTaskStepCommand): Promise<TaskRecord> {
    const context = await this.access.authorizeWorkContext(command);
    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
    };

    const task = await this.tasks.findById(command.taskId, scope);
    if (!task) {
      throw new TaskNotFoundError(command.taskId);
    }

    const step = task.steps.find((s) => s.id === command.stepId);
    if (!step) {
      throw new TaskStepNotFoundError(command.stepId);
    }

    if (command.expectedVersion !== undefined && task.version !== command.expectedVersion) {
      throw new TaskVersionConflictError(command.expectedVersion, task.version);
    }

    const targetEmployee = await this.employees.findById(task.employeeId);
    if (
      !targetEmployee ||
      targetEmployee.organizationId !== scope.organizationId ||
      targetEmployee.operatingCompanyId !== scope.operatingCompanyId ||
      targetEmployee.branchId !== scope.branchId
    ) {
      throw new EmployeeNotFoundError(task.employeeId);
    }

    const isOwnTask = targetEmployee.firebaseUid === command.firebaseUid;

    if (!command.done) {
      // Caso límite 1: Desmarcar un paso solo Gerencia
      const canManage = await this.access.isActionAllowed(context, 'MANAGE_TASKS');
      if (!canManage) {
        throw new TaskUncompleteStepGerenciaOnlyError();
      }
    } else {
      if (isOwnTask) {
        await this.access.authorize(command, 'COMPLETE_OWN_TASK_STEP');
      } else {
        await this.access.authorize(command, 'MANAGE_TASKS');
      }
    }

    const now = this.clock.now();

    return this.transactionManager.run(async (tx) => {
      const updated = await this.tasks.completeStep(
        {
          taskId: task.id,
          stepId: command.stepId,
          done: command.done,
          doneBy: command.firebaseUid,
          expectedVersion: command.expectedVersion,
          now,
        },
        tx,
      );

      await this.auditRepository.recordHrAdministrationEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'employee_task',
          entityId: updated.id,
          action: command.done ? 'TASK_STEP_COMPLETED' : 'TASK_STEP_UNCOMPLETED',
          changes: {
            stepId: step.id,
            stepText: step.text,
            done: command.done,
            status: updated.status,
            completedSteps: updated.completedSteps,
            totalSteps: updated.totalSteps,
            closedAt: updated.closedAt ? updated.closedAt.toISOString() : null,
          },
        },
        tx,
      );

      return updated;
    });
  }
}
