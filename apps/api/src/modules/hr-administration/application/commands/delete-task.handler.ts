import { Injectable } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { TaskRepositoryPort } from '../ports/task-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import { TaskNotFoundError, TaskVersionConflictError } from '../../domain/task-errors';
import { DeleteTaskCommand } from './delete-task.command';

@Injectable()
export class DeleteTaskHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly tasks: TaskRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(command: DeleteTaskCommand): Promise<void> {
    const { context, scope } = await this.access.authorize(command, 'MANAGE_TASKS');

    const task = await this.tasks.findById(command.taskId, scope);
    if (!task) {
      throw new TaskNotFoundError(command.taskId);
    }

    if (command.expectedVersion !== undefined && task.version !== command.expectedVersion) {
      throw new TaskVersionConflictError(command.expectedVersion, task.version);
    }

    await this.transactionManager.run(async (tx) => {
      await this.tasks.delete(task.id, command.expectedVersion, tx);

      await this.auditRepository.recordHrAdministrationEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'employee_task',
          entityId: task.id,
          action: 'TASK_DELETED',
          changes: {
            employeeId: task.employeeId,
            title: task.title,
            deletedBy: command.firebaseUid,
          },
        },
        tx,
      );
    });
  }
}
