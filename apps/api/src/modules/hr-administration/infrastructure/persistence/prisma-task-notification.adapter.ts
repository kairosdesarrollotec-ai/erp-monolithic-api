import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { calendarDateToString } from '../../../../common/time/lima-time';
import {
  TaskNotificationPort,
  TaskOverdueNotificationInput,
} from '../../application/ports/task-notification.port';

@Injectable()
export class PrismaTaskNotificationAdapter extends TaskNotificationPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async notifyOverdue(input: TaskOverdueNotificationInput, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const dueDateStr = calendarDateToString(input.dueDateLima);
    const result = await client.notificationReadModel.createMany({
      data: [
        {
          organizationId: input.organizationId,
          companyId: input.operatingCompanyId,
          branchId: input.branchId,
          recipientFirebaseUid: input.recipientFirebaseUid,
          notificationType: 'TASK_OVERDUE',
          isEscalated: false,
          title: `Pendiente vencido: ${input.taskTitle}`,
          deepLink: `/personal/pendientes/${input.taskId}`,
          sourceEventId: `task-overdue:${input.taskId}:${dueDateStr}`,
          createdAt: new Date(),
        },
      ],
      skipDuplicates: true,
    });
    return result.count > 0;
  }
}
