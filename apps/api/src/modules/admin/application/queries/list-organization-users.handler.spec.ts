import { ForbiddenException } from '@nestjs/common';
import { ListOrganizationUsersHandler } from './list-organization-users.handler';
import { ListOrganizationUsersQuery } from './list-organization-users.query';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { AdminUserRepositoryPort, AdminAssignmentRecord } from '../ports/admin-user-repository.port';
import { IdentityLookupPort } from '../ports/identity-lookup.port';
import { AdminMatrixAuthorizationService } from '../services/admin-matrix-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import type { WorkerRole } from '../../../users/domain/worker-role';
import { testRole } from '../../../users/testing/role-fixtures';

function buildAuthorization(role: WorkerRole = 'ADMINISTRACION', rejects?: Error) {
  return {
    authorize: rejects
      ? jest.fn().mockRejectedValue(rejects)
      : jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'company-1', branchId: 'branch-1', ...testRole(role) }),
  } as unknown as WorkContextAuthorizationService;
}

function buildAdminAuthorization(allowed = true) {
  return {
    assertAllowed: jest.fn().mockImplementation(async () => {
      if (!allowed) throw new ForbiddenException();
    }),
  } as unknown as AdminMatrixAuthorizationService;
}

function buildMatrixAuthorization(canViewActors = true) {
  return {
    isAllowed: jest.fn().mockResolvedValue(canViewActors),
    assertAllowed: jest.fn(),
  } as unknown as MatrixAuthorizationService;
}

function buildAdminUsers(records: AdminAssignmentRecord[] = [], lastLoginMap: Record<string, Date | null> = {}) {
  const repo: jest.Mocked<AdminUserRepositoryPort> = {
    listAssignmentsByOrganization: jest.fn().mockResolvedValue(records),
    findCompanyBranchOwnership: jest.fn(),
    createOrReactivateAssignment: jest.fn(),
    deactivateAssignment: jest.fn(),
    companyBelongsToOrganization: jest.fn(),
    listEffectiveAssignments: jest.fn(),
    listCompaniesWithBranches: jest.fn(),
    findLastLoginByUids: jest.fn().mockResolvedValue(lastLoginMap),
  };
  return repo;
}

function buildIdentity(emails: Record<string, string | null> = {}) {
  const repo: jest.Mocked<IdentityLookupPort> = {
    findUidByEmail: jest.fn(),
    provisionUser: jest.fn(),
    findEmailsByUids: jest.fn().mockResolvedValue(emails),
    findUsersByUids: jest.fn().mockImplementation(async (uids: string[]) => {
      const res: Record<string, { email: string | null; name: string | null }> = {};
      for (const uid of uids) {
        res[uid] = { email: emails[uid] ?? null, name: null };
      }
      return res;
    }),
  };
  return repo;
}

describe('ListOrganizationUsersHandler', () => {
  it('lista las asignaciones de la organizacion con correo, mfaEnrolled y lastLoginAt si tiene AUDIT.VIEW_ACTORS', async () => {
    const authorization = buildAuthorization();
    const record: AdminAssignmentRecord = {
      id: 'assign-1',
      firebaseUid: 'uid-1',
      companyId: 'company-1',
      companyName: 'VeloxRent',
      branchId: 'branch-1',
      branchName: 'Sede Central',
      role: { id: 'role-FRONT_OFFICE', name: 'Front Office', key: 'FRONT_OFFICE' },
      active: true,
      mfaEnrolledAt: new Date('2026-09-01T00:00:00Z'),
    };
    const adminUsers = buildAdminUsers([record], { 'uid-1': new Date('2026-11-20T10:00:00.000Z') });
    const identity = buildIdentity({ 'uid-1': 'usuario@veloxrent.pe' });
    const matrixAuth = buildMatrixAuthorization(true);
    const handler = new ListOrganizationUsersHandler(authorization, buildAdminAuthorization(true), matrixAuth, adminUsers, identity);

    const result = await handler.execute(new ListOrganizationUsersQuery('uid-admin', 'company-1', 'branch-1'));

    expect(adminUsers.listAssignmentsByOrganization).toHaveBeenCalledWith('org-1');
    expect(identity.findEmailsByUids).toHaveBeenCalledWith(['uid-1']);
    expect(adminUsers.findLastLoginByUids).toHaveBeenCalledWith(['uid-1'], { 'uid-1': 'usuario@veloxrent.pe' });
    expect(result).toEqual([
      {
        id: 'assign-1',
        firebaseUid: 'uid-1',
        email: 'usuario@veloxrent.pe',
        companyId: 'company-1',
        companyName: 'VeloxRent',
        branchId: 'branch-1',
        branchName: 'Sede Central',
        role: { id: 'role-FRONT_OFFICE', name: 'Front Office', key: 'FRONT_OFFICE' },
        active: true,
        mfaEnrolled: true,
        lastLoginAt: '2026-11-20T10:00:00.000Z',
      },
    ]);
  });

  it('devuelve lastLoginAt en null cuando el usuario carece de AUDIT.VIEW_ACTORS', async () => {
    const authorization = buildAuthorization();
    const record: AdminAssignmentRecord = {
      id: 'assign-1',
      firebaseUid: 'uid-1',
      companyId: 'company-1',
      companyName: 'VeloxRent',
      branchId: 'branch-1',
      branchName: 'Sede Central',
      role: { id: 'role-FRONT_OFFICE', name: 'Front Office', key: 'FRONT_OFFICE' },
      active: true,
      mfaEnrolledAt: null,
    };
    const adminUsers = buildAdminUsers([record], { 'uid-1': new Date('2026-11-20T10:00:00.000Z') });
    const identity = buildIdentity({ 'uid-1': 'usuario@veloxrent.pe' });
    const matrixAuth = buildMatrixAuthorization(false);
    const handler = new ListOrganizationUsersHandler(authorization, buildAdminAuthorization(true), matrixAuth, adminUsers, identity);

    const result = await handler.execute(new ListOrganizationUsersQuery('uid-admin', 'company-1', 'branch-1'));

    expect(adminUsers.findLastLoginByUids).not.toHaveBeenCalled();
    expect(result[0].lastLoginAt).toBeNull();
  });

  it('rechaza cuando el rol autorizado no es ADMINISTRACION', async () => {
    const authorization = buildAuthorization('FRONT_OFFICE');
    const handler = new ListOrganizationUsersHandler(authorization, buildAdminAuthorization(false), buildMatrixAuthorization(), buildAdminUsers(), buildIdentity());

    await expect(
      handler.execute(new ListOrganizationUsersQuery('uid-1', 'company-1', 'branch-1')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('propaga el 403 de la autorizacion cuando la combinacion empresa/sede no es vigente', async () => {
    const authorization = buildAuthorization('ADMINISTRACION', new ForbiddenException());
    const handler = new ListOrganizationUsersHandler(authorization, buildAdminAuthorization(true), buildMatrixAuthorization(), buildAdminUsers(), buildIdentity());

    await expect(
      handler.execute(new ListOrganizationUsersQuery('uid-1', 'company-ajena', 'branch-ajena')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('no llama a la identidad cuando no hay asignaciones', async () => {
    const authorization = buildAuthorization();
    const adminUsers = buildAdminUsers([]);
    const identity = buildIdentity();
    const handler = new ListOrganizationUsersHandler(authorization, buildAdminAuthorization(true), buildMatrixAuthorization(), adminUsers, identity);

    const result = await handler.execute(new ListOrganizationUsersQuery('uid-admin', 'company-1', 'branch-1'));

    expect(identity.findEmailsByUids).not.toHaveBeenCalled();
    expect(result).toEqual([]);
  });
});
