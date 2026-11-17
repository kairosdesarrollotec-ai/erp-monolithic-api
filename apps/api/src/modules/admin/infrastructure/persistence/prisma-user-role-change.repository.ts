import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { toWorkerRoleKey } from '../../../users/domain/worker-role';
import {
  RoleChangeAssignmentRecord,
  UserRoleChangeRepositoryPort,
} from '../../application/ports/user-role-change-repository.port';

@Injectable()
export class PrismaUserRoleChangeRepository implements UserRoleChangeRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findAssignment(
    id: string,
    organizationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<RoleChangeAssignmentRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.userCompanyAssignment.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        firebaseUid: true,
        companyId: true,
        branchId: true,
        active: true,
        roleRecord: { select: { id: true, name: true, key: true } },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      firebaseUid: row.firebaseUid,
      companyId: row.companyId,
      branchId: row.branchId,
      active: row.active,
      role: { id: row.roleRecord.id, name: row.roleRecord.name, key: toWorkerRoleKey(row.roleRecord.key) },
    };
  }

  async findActiveScopes(
    firebaseUid: string,
    organizationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Array<{ companyId: string; branchId: string }>> {
    const client = tx ?? this.prisma;
    const now = new Date();
    const rows = await client.userCompanyAssignment.findMany({
      where: {
        firebaseUid,
        organizationId,
        active: true,
        validFrom: { lte: now },
        OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      },
      select: { companyId: true, branchId: true },
    });
    return rows.map((r) => ({ companyId: r.companyId, branchId: r.branchId }));
  }

  async updateAssignmentRole(
    input: { id: string; organizationId: string; roleId: string },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.userCompanyAssignment.updateMany({
      where: { id: input.id, organizationId: input.organizationId },
      data: { roleId: input.roleId },
    });
  }

  async clearMfaEnrollment(
    input: { firebaseUid: string; organizationId: string },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.userProfile.upsert({
      where: { firebaseUid: input.firebaseUid },
      create: {
        firebaseUid: input.firebaseUid,
        organizationId: input.organizationId,
        requiresPasswordChange: false,
        mfaEnrolledAt: null,
      },
      update: {
        mfaEnrolledAt: null,
      },
    });
  }
}
