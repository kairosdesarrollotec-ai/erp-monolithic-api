import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  AuthorizedWorkContext,
  WorkContextAuthorizationService,
} from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { ExpenseAction } from '../../domain/expense.types';

@Injectable()
export class ExpenseAccessService {
  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly prisma: PrismaService,
  ) {}

  async authorize(input: {
    firebaseUid: string;
    companyId: string;
    branchId?: string | null;
    action: ExpenseAction;
  }): Promise<AuthorizedWorkContext> {
    let branchId = input.branchId;

    if (!branchId) {
      const assignment = await this.prisma.userCompanyAssignment.findFirst({
        where: {
          firebaseUid: input.firebaseUid,
          companyId: input.companyId,
          active: true,
          validFrom: { lte: new Date() },
          OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }],
        },
        select: { branchId: true },
      });

      if (assignment) {
        branchId = assignment.branchId;
      }
    }

    const context = await this.workContext.authorize({
      firebaseUid: input.firebaseUid,
      companyId: input.companyId,
      branchId: branchId || '',
    });

    await this.matrixAuth.assertAllowed(
      context.organizationId,
      context.roleId,
      'EXPENSE',
      input.action,
      { companyId: context.companyId, branchId: context.branchId },
    );

    return context;
  }

  async resolveContext(input: {
    firebaseUid: string;
    companyId: string;
    branchId?: string | null;
  }): Promise<AuthorizedWorkContext> {
    let branchId = input.branchId;

    if (!branchId) {
      const assignment = await this.prisma.userCompanyAssignment.findFirst({
        where: {
          firebaseUid: input.firebaseUid,
          companyId: input.companyId,
          active: true,
          validFrom: { lte: new Date() },
          OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }],
        },
        select: { branchId: true },
      });

      if (assignment) {
        branchId = assignment.branchId;
      }
    }

    return this.workContext.authorize({
      firebaseUid: input.firebaseUid,
      companyId: input.companyId,
      branchId: branchId || '',
    });
  }

  async isAllowed(
    context: AuthorizedWorkContext,
    action: ExpenseAction,
  ): Promise<boolean> {
    return this.matrixAuth.isAllowed(
      context.organizationId,
      context.roleId,
      'EXPENSE',
      action,
      { companyId: context.companyId, branchId: context.branchId },
    );
  }
}
