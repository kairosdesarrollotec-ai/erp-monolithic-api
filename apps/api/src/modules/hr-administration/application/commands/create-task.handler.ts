import { Injectable } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { calendarDateToString, isDateOnlyString, limaDateStartToUtc } from '../../../../common/time/lima-time';
import { EmployeeRepositoryPort } from '../ports/employee-repository.port';
import { TaskRecord, TaskRepositoryPort } from '../ports/task-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import { EmployeeNotFoundError } from '../../domain/hr-administration-errors';
import {
  TaskDueDateGerenciaOnlyError,
  TaskDueDateInvalidError,
  TaskStepsRequiredError,
  TaskStepTextRequiredError,
  TaskTitleRequiredError,
} from '../../domain/task-errors';
import { CreateTaskCommand } from './create-task.command';

@Injectable()
export class CreateTaskHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly tasks: TaskRepositoryPort,
    private readonly employees: EmployeeRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(command: CreateTaskCommand): Promise<TaskRecord> {
    const context = await this.access.authorizeWorkContext(command);
    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
    };

    const targetEmployee = await this.employees.findById(command.employeeId);
    if (
      !targetEmployee ||
      targetEmployee.organizationId !== scope.organizationId ||
      targetEmployee.operatingCompanyId !== scope.operatingCompanyId ||
      targetEmployee.branchId !== scope.branchId
    ) {
      throw new EmployeeNotFoundError(command.employeeId);
    }

    const isOwnTask = targetEmployee.firebaseUid === command.firebaseUid;

    if (isOwnTask) {
      await this.access.authorize(command, 'CREATE_OWN_TASK');
    } else {
      await this.access.authorize(command, 'MANAGE_TASKS');
    }

    let dueDateLima: Date | undefined;
    if (command.dueDateLima && command.dueDateLima.trim().length > 0) {
      const canManage = await this.access.isActionAllowed(context, 'MANAGE_TASKS');
      if (!canManage) {
        throw new TaskDueDateGerenciaOnlyError();
      }
      const rawDate = command.dueDateLima.trim();
      if (!isDateOnlyString(rawDate)) {
        throw new TaskDueDateInvalidError();
      }
      try {
        dueDateLima = limaDateStartToUtc(rawDate);
      } catch {
        throw new TaskDueDateInvalidError();
      }
    }

    const title = command.title?.trim();
    if (!title || title.length === 0) {
      throw new TaskTitleRequiredError();
    }

    if (!Array.isArray(command.steps) || command.steps.length === 0) {
      throw new TaskStepsRequiredError();
    }

    const cleanedSteps: { text: string; position: number }[] = [];
    for (let i = 0; i < command.steps.length; i++) {
      const stepText = command.steps[i]?.trim();
      if (!stepText || stepText.length === 0) {
        throw new TaskStepTextRequiredError();
      }
      cleanedSteps.push({ text: stepText, position: i + 1 });
    }

    const now = this.clock.now();

    return this.transactionManager.run(async (tx) => {
      const created = await this.tasks.create(
        {
          ...scope,
          employeeId: targetEmployee.id,
          title,
          dueDateLima,
          createdBy: command.firebaseUid,
          steps: cleanedSteps,
          now,
        },
        tx,
      );

      await this.auditRepository.recordHrAdministrationEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'employee_task',
          entityId: created.id,
          action: 'TASK_CREATED',
          changes: {
            employeeId: created.employeeId,
            title: created.title,
            stepsCount: created.steps.length,
            dueDateLima: created.dueDateLima ? calendarDateToString(created.dueDateLima) : null,
            createdBy: command.firebaseUid,
          },
        },
        tx,
      );

      return created;
    });
  }
}
