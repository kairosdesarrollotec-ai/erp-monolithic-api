import type { Prisma } from '@prisma/client';

export interface TaskOverdueNotificationInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  recipientFirebaseUid: string;
  taskId: string;
  taskTitle: string;
  dueDateLima: Date;
}

export abstract class TaskNotificationPort {
  abstract notifyOverdue(input: TaskOverdueNotificationInput, tx?: Prisma.TransactionClient): Promise<boolean>;
}
