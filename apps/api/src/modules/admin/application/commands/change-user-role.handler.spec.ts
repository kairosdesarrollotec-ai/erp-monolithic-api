import { ForbiddenException } from '@nestjs/common';
import { ChangeUserRoleHandler } from './change-user-role.handler';
import { ChangeUserRoleCommand } from './change-user-role.command';
import type { WorkerRole } from '../../../users/domain/worker-role';
import { testRole } from '../../../users/testing/role-fixtures';
import type { RoleChangeAssignmentRecord } from '../ports/user-role-change-repository.port';
import type { RoleRecord } from '../ports/role-repository.port';
import { LastAdministratorRoleError, RoleNotAssignableError } from '../../domain/role-errors';
import {
  CannotChangeOwnRoleError,
  LastPlatformAdminError,
  PlatformAdminRoleRestrictedError,
  RoleChangeAssignmentInactiveError,
  RoleChangeAssignmentNotFoundError,
  RoleChangeOutOfScopeError,
  RoleUnchangedError,
} from '../../domain/user-role-change-errors';

const FAKE_TX = { __fakeTx: true } as any;

const roleRecord = (key: WorkerRole, over: Partial<RoleRecord> = {}): RoleRecord => ({
  id: `role-${key}`,
  organizationId: 'org-1',
  key,
  name: key,
  isSystem: true,
  active: true,
  version: 1,
  ...over,
});

function build(
  opts: {
    actorRole?: WorkerRole;
    allowed?: boolean;
    target?: Partial<RoleChangeAssignmentRecord> | null;
    newRole?: RoleRecord | null;
    activePlatformAdmins?: number;
    administratorsBefore?: string[];
    administratorsAfter?: string[];
    revokeFails?: boolean;
    actorScopes?: Array<{ companyId: string; branchId: string }>;
  } = {},
) {
  const { actorRole = 'GERENCIA', allowed = true, activePlatformAdmins = 2, revokeFails = false } = opts;
  const target: RoleChangeAssignmentRecord | null =
    opts.target === null
      ? null
      : {
          id: 'assign-1',
          firebaseUid: 'uid-target',
          companyId: 'company-1',
          branchId: 'branch-1',
          active: true,
          role: { id: 'role-FRONT_OFFICE', name: 'Front Office', key: 'FRONT_OFFICE' },
          ...opts.target,
        };
  const newRole = opts.newRole === undefined ? roleRecord('ADMINISTRACION') : opts.newRole;

  const workContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: 'org-1',
      companyId: 'company-1',
      branchId: 'branch-1',
      ...testRole(actorRole),
    }),
  } as any;
  const adminAuthorization = {
    assertAllowed: jest.fn().mockImplementation(async () => {
      if (!allowed) throw new ForbiddenException();
    }),
  } as any;
  const userRoleChange = {
    findAssignment: jest.fn().mockResolvedValue(target),
    updateAssignmentRole: jest.fn().mockResolvedValue(undefined),
    findActiveScopes: jest.fn().mockResolvedValue(opts.actorScopes ?? [{ companyId: 'company-1', branchId: 'branch-1' }]),
  } as any;
  const roles = {
    findById: jest.fn().mockResolvedValue(newRole),
    countActiveAssignments: jest.fn().mockResolvedValue(activePlatformAdmins),
  } as any;
  const administratorGuard = {
    administratorAssignmentIds: jest
      .fn()
      .mockResolvedValueOnce(opts.administratorsBefore ?? ['assign-admin-1'])
      .mockResolvedValue(opts.administratorsAfter ?? ['assign-admin-1']),
  } as any;
  const audit = { recordAdminEvent: jest.fn().mockResolvedValue(undefined) } as any;
  const transactionManager = { run: jest.fn((work: any) => work(FAKE_TX)) } as any;
  const sessions = {
    revokeSessions: revokeFails ? jest.fn().mockRejectedValue(new Error('firebase caido')) : jest.fn().mockResolvedValue(undefined),
  } as any;

  const handler = new ChangeUserRoleHandler(
    workContext,
    adminAuthorization,
    userRoleChange,
    roles,
    administratorGuard,
    audit,
    transactionManager,
    sessions,
  );
  return { handler, workContext, adminAuthorization, userRoleChange, roles, administratorGuard, audit, transactionManager, sessions };
}

const cmd = (over: Partial<ChangeUserRoleCommand> = {}) =>
  new ChangeUserRoleCommand(
    over.actorFirebaseUid ?? 'uid-actor',
    over.actorCompanyId ?? 'company-1',
    over.actorBranchId ?? 'branch-1',
    over.assignmentId ?? 'assign-1',
    over.newRoleId ?? 'role-ADMINISTRACION',
  );

describe('ChangeUserRoleHandler - cambiar rol de usuario', () => {
  it('Gerencia cambia el rol de un usuario de su sede: actualiza, audita (quien, a quien, rol anterior y nuevo) y cierra su sesion', async () => {
    const { handler, adminAuthorization, userRoleChange, audit, sessions, transactionManager } = build();

    await handler.execute(cmd());

    expect(adminAuthorization.assertAllowed).toHaveBeenCalledWith('org-1', 'role-GERENCIA', 'CHANGE_USER_ROLE', {
      companyId: 'company-1',
      branchId: 'branch-1',
    });
    expect(transactionManager.run).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledWith(
      { id: 'assign-1', organizationId: 'org-1', roleId: 'role-ADMINISTRACION' },
      FAKE_TX,
    );
    expect(audit.recordAdminEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        actorUserId: 'uid-actor',
        targetFirebaseUid: 'uid-target',
        action: 'USER_ROLE_CHANGED',
        changes: expect.objectContaining({
          assignmentId: 'assign-1',
          previousRoleId: 'role-FRONT_OFFICE',
          previousRoleKey: 'FRONT_OFFICE',
          newRoleId: 'role-ADMINISTRACION',
          newRoleKey: 'ADMINISTRACION',
        }),
      }),
      FAKE_TX,
    );
    expect(sessions.revokeSessions).toHaveBeenCalledWith('uid-target');
  });

  it('Administrador de Plataforma cambia el rol de un usuario de OTRA sede (sin limite de sede)', async () => {
    const { handler, userRoleChange, sessions } = build({
      actorRole: 'PLATFORM_ADMIN',
      target: { companyId: 'company-9', branchId: 'branch-9' },
    });

    await handler.execute(cmd());

    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledTimes(1);
    expect(sessions.revokeSessions).toHaveBeenCalledWith('uid-target');
  });

  it('sin el permiso ADMIN.CHANGE_USER_ROLE: 403 y no se lee ni se escribe nada', async () => {
    const { handler, userRoleChange, audit, sessions } = build({ actorRole: 'FINANZAS', allowed: false });

    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(ForbiddenException);
    expect(userRoleChange.findAssignment).not.toHaveBeenCalled();
    expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
    expect(audit.recordAdminEvent).not.toHaveBeenCalled();
    expect(sessions.revokeSessions).not.toHaveBeenCalled();
  });

  it('nadie puede cambiar su propio rol (ni siquiera Administrador de Plataforma)', async () => {
    for (const actorRole of ['GERENCIA', 'PLATFORM_ADMIN'] as WorkerRole[]) {
      const { handler, userRoleChange, sessions } = build({ actorRole, target: { firebaseUid: 'uid-actor' } });
      await expect(handler.execute(cmd())).rejects.toBeInstanceOf(CannotChangeOwnRoleError);
      expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
      expect(sessions.revokeSessions).not.toHaveBeenCalled();
    }
  });

  it('Gerencia no puede cambiar roles de usuarios de otra sede ni de otra empresa', async () => {
    for (const target of [{ branchId: 'branch-9' }, { companyId: 'company-9' }]) {
      const { handler, userRoleChange, sessions } = build({ target });
      await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleChangeOutOfScopeError);
      expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
      expect(sessions.revokeSessions).not.toHaveBeenCalled();
    }
  });

  it('Gerencia con varias sedes activas: puede cambiar el rol de un usuario de otra de SUS sedes', async () => {
    const { handler, userRoleChange, userRoleChange: repo, sessions } = build({
      target: { companyId: 'company-2', branchId: 'branch-2' },
      actorScopes: [
        { companyId: 'company-1', branchId: 'branch-1' },
        { companyId: 'company-2', branchId: 'branch-2' },
      ],
    });

    await handler.execute(cmd());

    expect(repo.findActiveScopes).toHaveBeenCalledWith('uid-actor', 'org-1', FAKE_TX);
    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledTimes(1);
    expect(sessions.revokeSessions).toHaveBeenCalledWith('uid-target');
  });

  it('Gerencia con varias sedes: una sede donde NO tiene asignacion activa sigue rechazada', async () => {
    const { handler, userRoleChange } = build({
      target: { companyId: 'company-3', branchId: 'branch-3' },
      actorScopes: [
        { companyId: 'company-1', branchId: 'branch-1' },
        { companyId: 'company-2', branchId: 'branch-2' },
      ],
    });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleChangeOutOfScopeError);
    expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
  });

  it('misma empresa pero otra sede donde no tiene asignacion: rechazada (el par empresa/sede debe coincidir)', async () => {
    const { handler } = build({
      target: { companyId: 'company-2', branchId: 'branch-1' },
      actorScopes: [
        { companyId: 'company-1', branchId: 'branch-1' },
        { companyId: 'company-2', branchId: 'branch-2' },
      ],
    });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleChangeOutOfScopeError);
  });

  it('Administrador de Plataforma no consulta el alcance de sedes (no tiene limite)', async () => {
    const { handler, userRoleChange } = build({ actorRole: 'PLATFORM_ADMIN', target: { companyId: 'company-9', branchId: 'branch-9' } });
    await handler.execute(cmd());
    expect(userRoleChange.findActiveScopes).not.toHaveBeenCalled();
  });

  it('asignacion inexistente o de otra organizacion: 404', async () => {
    const { handler, userRoleChange } = build({ target: null });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleChangeAssignmentNotFoundError);
    expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
  });

  it('asignacion dada de baja: 409', async () => {
    const { handler } = build({ target: { active: false } });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleChangeAssignmentInactiveError);
  });

  it('rol nuevo inexistente, inactivo o de otra organizacion: 400', async () => {
    for (const newRole of [null, roleRecord('ADMINISTRACION', { active: false })]) {
      const { handler, userRoleChange } = build({ newRole });
      await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleNotAssignableError);
      expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
    }
  });

  it('mismo rol que ya tiene: 409', async () => {
    const { handler } = build({ newRole: roleRecord('FRONT_OFFICE') });
    await expect(handler.execute(cmd({ newRoleId: 'role-FRONT_OFFICE' }))).rejects.toBeInstanceOf(RoleUnchangedError);
  });

  it('Gerencia no puede asignar el rol de Administrador de Plataforma', async () => {
    const { handler, userRoleChange } = build({ newRole: roleRecord('PLATFORM_ADMIN') });
    await expect(handler.execute(cmd({ newRoleId: 'role-PLATFORM_ADMIN' }))).rejects.toBeInstanceOf(PlatformAdminRoleRestrictedError);
    expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
  });

  it('Gerencia no puede quitarle el rol a un Administrador de Plataforma', async () => {
    const { handler, userRoleChange } = build({
      target: { role: { id: 'role-PLATFORM_ADMIN', name: 'Administrador de Plataforma', key: 'PLATFORM_ADMIN' } },
    });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(PlatformAdminRoleRestrictedError);
    expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
  });

  it('Administrador de Plataforma puede asignar el rol de Administrador de Plataforma a otro usuario', async () => {
    const { handler, userRoleChange } = build({ actorRole: 'PLATFORM_ADMIN', newRole: roleRecord('PLATFORM_ADMIN') });
    await handler.execute(cmd({ newRoleId: 'role-PLATFORM_ADMIN' }));
    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledTimes(1);
  });

  it('no se deja a la organizacion sin Administrador de Plataforma (ultimo PLATFORM_ADMIN): 409', async () => {
    const { handler, userRoleChange, sessions } = build({
      actorRole: 'PLATFORM_ADMIN',
      activePlatformAdmins: 1,
      target: { role: { id: 'role-PLATFORM_ADMIN', name: 'Administrador de Plataforma', key: 'PLATFORM_ADMIN' } },
    });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(LastPlatformAdminError);
    expect(userRoleChange.updateAssignmentRole).not.toHaveBeenCalled();
    expect(sessions.revokeSessions).not.toHaveBeenCalled();
  });

  it('un Administrador de Plataforma puede degradar a otro cuando queda al menos otro', async () => {
    const { handler, userRoleChange } = build({
      actorRole: 'PLATFORM_ADMIN',
      activePlatformAdmins: 2,
      target: { role: { id: 'role-PLATFORM_ADMIN', name: 'Administrador de Plataforma', key: 'PLATFORM_ADMIN' } },
    });
    await handler.execute(cmd());
    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledTimes(1);
  });

  it('si el cambio dejaria a la organizacion sin administrador por permisos: 409 (se revierte porque el error corta la transaccion)', async () => {
    const { handler, audit, sessions } = build({ administratorsBefore: ['assign-1'], administratorsAfter: [] });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(LastAdministratorRoleError);
    expect(audit.recordAdminEvent).not.toHaveBeenCalled();
    expect(sessions.revokeSessions).not.toHaveBeenCalled();
  });

  it('si no habia administradores antes, el cambio no se bloquea por esa regla', async () => {
    const { handler, userRoleChange } = build({ administratorsBefore: [], administratorsAfter: [] });
    await handler.execute(cmd());
    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledTimes(1);
  });

  it('si falla el cierre de sesion en el proveedor de identidad, el cambio de rol igual queda hecho (no lanza error)', async () => {
    const { handler, userRoleChange, audit } = build({ revokeFails: true });
    await expect(handler.execute(cmd())).resolves.toBeUndefined();
    expect(userRoleChange.updateAssignmentRole).toHaveBeenCalledTimes(1);
    expect(audit.recordAdminEvent).toHaveBeenCalledTimes(1);
  });

  it('la sesion se cierra DESPUES de confirmar la transaccion (no antes)', async () => {
    const order: string[] = [];
    const built = build();
    built.transactionManager.run.mockImplementation(async (work: any) => {
      const result = await work(FAKE_TX);
      order.push('commit');
      return result;
    });
    built.sessions.revokeSessions.mockImplementation(async () => {
      order.push('revoke');
    });
    await built.handler.execute(cmd());
    expect(order).toEqual(['commit', 'revoke']);
  });
});
