import { Injectable } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { calendarDateToString, isDateOnlyString, limaDateStartToUtc } from '../../../../common/time/lima-time';
import { TaskRecord, TaskRepositoryPort } from '../ports/task-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import {
  TaskDueDateInvalidError,
  TaskNotFoundError,
  TaskStepsRequiredError,
  TaskStepTextRequiredError,
  TaskTitleRequiredError,
  TaskVersionConflictError,
} from '../../domain/task-errors';
import { EditTaskCommand } from './edit-task.command';

@Injectable()
export class EditTaskHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly tasks: TaskRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(command: EditTaskCommand): Promise<TaskRecord> {
    const { context, scope } = await this.access.authorize(command, 'MANAGE_TASKS');

    const task = await this.tasks.findById(command.taskId, scope);
    if (!task) {
      throw new TaskNotFoundError(command.taskId);
    }

    if (command.expectedVersion !== undefined && task.version !== command.expectedVersion) {
      throw new TaskVersionConflictError(command.expectedVersion, task.version);
    }

    let parsedDueDate: Date | null | undefined;
    if (command.dueDateLima !== undefined) {
      if (command.dueDateLima === null || command.dueDateLima.trim().length === 0) {
        parsedDueDate = null;
      } else {
        const rawDate = command.dueDateLima.trim();
        if (!isDateOnlyString(rawDate)) {
          throw new TaskDueDateInvalidError();
        }
        try {
          parsedDueDate = limaDateStartToUtc(rawDate);
        } catch {
          throw new TaskDueDateInvalidError();
        }
      }
    }

    const trimmedTitle = command.title !== undefined ? command.title.trim() : undefined;
    if (trimmedTitle !== undefined && trimmedTitle.length === 0) {
      throw new TaskTitleRequiredError();
    }

    const stepsToAddFormatted = command.stepsToAdd?.map((text, idx) => {
      const trimmed = text?.trim();
      if (!trimmed) throw new TaskStepTextRequiredError();
      return { text: trimmed, position: task.steps.length + idx + 1 };
    });

    const stepsToUpdateFormatted = command.stepsToUpdate?.map((u) => {
      const text = u.text !== undefined ? u.text.trim() : undefined;
      if (text !== undefined && text.length === 0) throw new TaskStepTextRequiredError();
      return {
        id: u.id,
        text,
        position: u.position,
        isDone: u.isDone,
        doneBy: u.isDone ? command.firebaseUid : undefined,
      };
    });

    const now = this.clock.now();

    return this.transactionManager.run(async (tx) => {
      const removeSet = new Set(command.stepsToRemove ?? []);
      const survivingCount = task.steps.filter((s) => !removeSet.has(s.id)).length;
      const addedCount = stepsToAddFormatted?.length ?? 0;
      if (survivingCount + addedCount < 1) {
        throw new TaskStepsRequiredError();
      }

      const updated = await this.tasks.edit(
        {
          taskId: task.id,
          expectedVersion: command.expectedVersion,
          title: trimmedTitle,
          dueDateLima: parsedDueDate,
          stepsToAdd: stepsToAddFormatted,
          stepsToRemove: command.stepsToRemove,
          stepsToUpdate: stepsToUpdateFormatted,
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
          action: 'TASK_EDITED',
          changes: {
            title: updated.title,
            dueDateLima: updated.dueDateLima ? calendarDateToString(updated.dueDateLima) : null,
            status: updated.status,
            completedSteps: updated.completedSteps,
            totalSteps: updated.totalSteps,
            stepsCount: updated.steps.length,
            version: updated.version,
          },
        },
        tx,
      );

      return updated;
    });
  }
}
