import { Injectable, Logger } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { calendarDateToString } from '../../../../common/time/lima-time';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { TaskNotificationPort } from '../ports/task-notification.port';
import { TaskRepositoryPort } from '../ports/task-repository.port';

export const TASK_OVERDUE_SCHEDULER_ACTOR = 'system:task-overdue-scheduler';

export interface NotifyOverdueTasksResult {
  checked: number;
  notified: number;
}

@Injectable()
export class NotifyOverdueTasksHandler {
  private readonly logger = new Logger(NotifyOverdueTasksHandler.name);

  constructor(
    private readonly tasks: TaskRepositoryPort,
    private readonly notification: TaskNotificationPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly clock: ClockPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(): Promise<NotifyOverdueTasksResult> {
    const now = this.clock.now();
    const overdueTasks = await this.tasks.findOverduePendingNotification(now);

    let notified = 0;

    for (const task of overdueTasks) {
      try {
        await this.transactionManager.run(async (tx) => {
          if (task.recipientFirebaseUid) {
            await this.notification.notifyOverdue(
              {
                organizationId: task.organizationId,
                operatingCompanyId: task.operatingCompanyId,
                branchId: task.branchId,
                recipientFirebaseUid: task.recipientFirebaseUid,
                taskId: task.id,
                taskTitle: task.title,
                dueDateLima: task.dueDateLima,
              },
              tx,
            );
          }

          await this.tasks.markOverdueNotified(task.id, now, tx);

          await this.auditRepository.recordHrAdministrationEvent(
            {
              organizationId: task.organizationId,
              actorUserId: TASK_OVERDUE_SCHEDULER_ACTOR,
              entityType: 'employee_task',
              entityId: task.id,
              action: 'TASK_OVERDUE_NOTIFIED',
              changes: {
                employeeId: task.employeeId,
                title: task.title,
                recipientFirebaseUid: task.recipientFirebaseUid,
                dueDateLima: calendarDateToString(task.dueDateLima),
              },
            },
            tx,
          );

          notified++;
        });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Error al procesar aviso de vencimiento para el pendiente ${task.id}: ${message}`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    if (notified > 0) {
      this.logger.log(`Avisos de pendientes vencidos: ${notified} notificaciones emitidas.`);
    }

    return {
      checked: overdueTasks.length,
      notified,
    };
  }
}
