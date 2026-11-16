import { ForbiddenException } from '@nestjs/common';
import { ResetUserMfaHandler } from './reset-user-mfa.handler';
import { ResetUserMfaCommand } from './reset-user-mfa.command';
import { GetActivationStatusHandler } from '../../../users/application/queries/get-activation-status.handler';
import { GetActivationStatusQuery } from '../../../users/application/queries/get-activation-status.query';
import type { WorkerRole } from '../../../users/domain/worker-role';
import { testRole } from '../../../users/testing/role-fixtures';
import type { RoleChangeAssignmentRecord } from '../ports/user-role-change-repository.port';
import {
  CannotResetOwnMfaError,
  MfaResetAssignmentInactiveError,
  MfaResetIdentityProviderError,
  MfaResetOutOfScopeError,
  MfaResetPersistenceFailedError,
  RoleChangeAssignmentNotFoundError,
} from '../../domain/user-role-change-errors';

const FAKE_TX = { __fakeTx: true } as any;

function build(
  opts: {
    actorRole?: WorkerRole;
    allowed?: boolean;
    target?: Partial<RoleChangeAssignmentRecord> | null;
    clearMfaFails?: boolean;
    revokeFails?: boolean;
    dbFailsOnce?: boolean;
    actorScopes?: Array<{ companyId: string; branchId: string }>;
  } = {},
) {
  const {
    actorRole = 'GERENCIA',
    allowed = true,
    clearMfaFails = false,
    revokeFails = false,
    dbFailsOnce = false,
  } = opts;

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
    clearMfaEnrollment: jest.fn().mockResolvedValue(undefined),
    findActiveScopes: jest
      .fn()
      .mockResolvedValue(opts.actorScopes ?? [{ companyId: 'company-1', branchId: 'branch-1' }]),
  } as any;

  const audit = { recordAdminEvent: jest.fn().mockResolvedValue(undefined) } as any;

  let txAttempts = 0;
  const transactionManager = {
    run: jest.fn(async (work: any) => {
      txAttempts += 1;
      if (dbFailsOnce && txAttempts === 1) {
        throw new Error('fallo de conexion a PostgreSQL');
      }
      return work(FAKE_TX);
    }),
  } as any;

  const sessions = {
    clearMfaFactors: clearMfaFails
      ? jest.fn().mockRejectedValue(new Error('firebase updateUser caido'))
      : jest.fn().mockResolvedValue(undefined),
    revokeSessions: revokeFails
      ? jest.fn().mockRejectedValue(new Error('firebase revokeRefreshTokens caido'))
      : jest.fn().mockResolvedValue(undefined),
  } as any;

  const handler = new ResetUserMfaHandler(
    workContext,
    adminAuthorization,
    userRoleChange,
    audit,
    transactionManager,
    sessions,
  );
  return { handler, workContext, adminAuthorization, userRoleChange, audit, transactionManager, sessions };
}

const cmd = (over: Partial<ResetUserMfaCommand> = {}) =>
  new ResetUserMfaCommand(
    over.actorFirebaseUid ?? 'uid-actor',
    over.actorCompanyId ?? 'company-1',
    over.actorBranchId ?? 'branch-1',
    over.assignmentId ?? 'assign-1',
  );

describe('ResetUserMfaHandler - reiniciar autenticador (MFA) de otro usuario (REQ-VR-03)', () => {
  it.each(['GERENCIA', 'ADMINISTRACION'] as WorkerRole[])(
    'SC-ADM-PROP-01: %s con permiso ADMIN.RESET_USER_MFA reinicia el autenticador: primero limpia Firebase y revoca tokens, luego pone mfa_enrolled_at = null y audita USER_MFA_RESET en transaccion (sin guardar secreto anterior)',
    async (actorRole) => {
      const order: string[] = [];
      const built = build({ actorRole });
      built.sessions.clearMfaFactors.mockImplementation(async () => {
        order.push('firebase:clearMfaFactors');
      });
      built.sessions.revokeSessions.mockImplementation(async () => {
        order.push('firebase:revokeSessions');
      });
      built.userRoleChange.clearMfaEnrollment.mockImplementation(async () => {
        order.push('db:clearMfaEnrollment');
      });
      built.audit.recordAdminEvent.mockImplementation(async () => {
        order.push('db:recordAdminEvent');
      });

      await built.handler.execute(cmd());

      expect(built.adminAuthorization.assertAllowed).toHaveBeenCalledWith(
        'org-1',
        `role-${actorRole}`,
        'RESET_USER_MFA',
        { companyId: 'company-1', branchId: 'branch-1' },
      );
      expect(order).toEqual([
        'firebase:clearMfaFactors',
        'firebase:revokeSessions',
        'db:clearMfaEnrollment',
        'db:recordAdminEvent',
      ]);
      expect(built.sessions.clearMfaFactors).toHaveBeenCalledWith('uid-target');
      expect(built.sessions.revokeSessions).toHaveBeenCalledWith('uid-target');
      expect(built.transactionManager.run).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'Serializable',
      });
      expect(built.userRoleChange.clearMfaEnrollment).toHaveBeenCalledWith(
        { firebaseUid: 'uid-target', organizationId: 'org-1' },
        FAKE_TX,
      );
      expect(built.audit.recordAdminEvent).toHaveBeenCalledWith(
        {
          organizationId: 'org-1',
          actorUserId: 'uid-actor',
          targetFirebaseUid: 'uid-target',
          action: 'USER_MFA_RESET',
          changes: {
            assignmentId: 'assign-1',
            companyId: 'company-1',
            branchId: 'branch-1',
            roleId: 'role-FRONT_OFFICE',
            roleName: 'Front Office',
            roleKey: 'FRONT_OFFICE',
            sessionRevoked: true,
            mfaFactorsCleared: true,
          },
        },
        FAKE_TX,
      );
      const recordedChanges = built.audit.recordAdminEvent.mock.calls[0][0].changes;
      expect(JSON.stringify(recordedChanges)).not.toMatch(/secret|totp|seed/i);
    },
  );

  it('PLATFORM_ADMIN reinicia el autenticador de un usuario de cualquier sede (sin limite de sede)', async () => {
    const { handler, userRoleChange, sessions } = build({
      actorRole: 'PLATFORM_ADMIN',
      target: { companyId: 'company-9', branchId: 'branch-9' },
    });

    await handler.execute(cmd());

    expect(userRoleChange.findActiveScopes).not.toHaveBeenCalled();
    expect(sessions.clearMfaFactors).toHaveBeenCalledWith('uid-target');
    expect(sessions.revokeSessions).toHaveBeenCalledWith('uid-target');
    expect(userRoleChange.clearMfaEnrollment).toHaveBeenCalledTimes(1);
  });

  it('SC-ADM-PROP-03: sin el permiso ADMIN.RESET_USER_MFA responde 403 y no toca Firebase ni la base', async () => {
    const { handler, userRoleChange, audit, sessions } = build({ actorRole: 'FINANZAS', allowed: false });

    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(ForbiddenException);
    expect(userRoleChange.findAssignment).not.toHaveBeenCalled();
    expect(sessions.clearMfaFactors).not.toHaveBeenCalled();
    expect(sessions.revokeSessions).not.toHaveBeenCalled();
    expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
    expect(audit.recordAdminEvent).not.toHaveBeenCalled();
  });

  it('SC-ADM-PROP-04 / BR-ADM-PROP-05: nadie puede reiniciar su propio autenticador (ni siquiera PLATFORM_ADMIN)', async () => {
    for (const actorRole of ['ADMINISTRACION', 'GERENCIA', 'PLATFORM_ADMIN'] as WorkerRole[]) {
      const { handler, userRoleChange, audit, sessions } = build({
        actorRole,
        target: { firebaseUid: 'uid-actor' },
      });

      await expect(handler.execute(cmd())).rejects.toBeInstanceOf(CannotResetOwnMfaError);
      expect(sessions.clearMfaFactors).not.toHaveBeenCalled();
      expect(sessions.revokeSessions).not.toHaveBeenCalled();
      expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
      expect(audit.recordAdminEvent).not.toHaveBeenCalled();
    }
  });

  it('fuera del alcance de sedes activas del administrador: 403 MFA_RESET_OUT_OF_SCOPE y no toca Firebase ni la base', async () => {
    for (const target of [{ branchId: 'branch-9' }, { companyId: 'company-9' }]) {
      const { handler, userRoleChange, sessions } = build({ target });
      await expect(handler.execute(cmd())).rejects.toBeInstanceOf(MfaResetOutOfScopeError);
      expect(sessions.clearMfaFactors).not.toHaveBeenCalled();
      expect(sessions.revokeSessions).not.toHaveBeenCalled();
      expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
    }
  });

  it('administrador con varias sedes activas puede reiniciar el autenticador de un usuario de cualquiera de sus sedes', async () => {
    const { handler, userRoleChange, sessions } = build({
      target: { companyId: 'company-2', branchId: 'branch-2' },
      actorScopes: [
        { companyId: 'company-1', branchId: 'branch-1' },
        { companyId: 'company-2', branchId: 'branch-2' },
      ],
    });

    await handler.execute(cmd());

    expect(sessions.clearMfaFactors).toHaveBeenCalledWith('uid-target');
    expect(userRoleChange.clearMfaEnrollment).toHaveBeenCalledTimes(1);
  });

  it('asignacion inexistente o de otra organizacion: 404 ASSIGNMENT_NOT_FOUND sin tocar Firebase', async () => {
    const { handler, sessions, userRoleChange } = build({ target: null });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(RoleChangeAssignmentNotFoundError);
    expect(sessions.clearMfaFactors).not.toHaveBeenCalled();
    expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
  });

  it('asignacion dada de baja: 409 ASSIGNMENT_INACTIVE sin tocar Firebase', async () => {
    const { handler, sessions, userRoleChange } = build({ target: { active: false } });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(MfaResetAssignmentInactiveError);
    expect(sessions.clearMfaFactors).not.toHaveBeenCalled();
    expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
  });

  it('si Firebase falla al limpiar el segundo factor o al revocar tokens, lanza 503 MFA_RESET_IDENTITY_PROVIDER_FAILED y NO modifica la base ni audita', async () => {
    for (const failMode of [{ clearMfaFails: true }, { revokeFails: true }]) {
      const { handler, transactionManager, userRoleChange, audit } = build(failMode);

      await expect(handler.execute(cmd())).rejects.toBeInstanceOf(MfaResetIdentityProviderError);
      expect(transactionManager.run).not.toHaveBeenCalled();
      expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
      expect(audit.recordAdminEvent).not.toHaveBeenCalled();
    }
  });

  it('si la base falla despues de que Firebase tuvo exito, lanza 503 MFA_RESET_PERSISTENCE_FAILED indicando al administrador que reintente, y el reintento es idempotente y completa el registro', async () => {
    const { handler, sessions, userRoleChange, audit } = build({ dbFailsOnce: true });

    // Primer intento: Firebase limpia el segundo factor y revoca tokens, pero la base falla.
    let caughtError: unknown;
    try {
      await handler.execute(cmd());
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(MfaResetPersistenceFailedError);
    expect((caughtError as MfaResetPersistenceFailedError).code).toBe('MFA_RESET_PERSISTENCE_FAILED');
    expect((caughtError as MfaResetPersistenceFailedError).detail).toMatch(/Vuelve a intentarlo/i);
    expect(sessions.clearMfaFactors).toHaveBeenCalledTimes(1);
    expect(sessions.revokeSessions).toHaveBeenCalledTimes(1);
    expect(userRoleChange.clearMfaEnrollment).not.toHaveBeenCalled();
    expect(audit.recordAdminEvent).not.toHaveBeenCalled();

    // Segundo intento (reintento del administrador): es idempotente y completa mfa_enrolled_at = null + USER_MFA_RESET.
    await expect(handler.execute(cmd())).resolves.toBeUndefined();
    expect(sessions.clearMfaFactors).toHaveBeenCalledTimes(2);
    expect(sessions.revokeSessions).toHaveBeenCalledTimes(2);
    expect(userRoleChange.clearMfaEnrollment).toHaveBeenCalledTimes(1);
    expect(audit.recordAdminEvent).toHaveBeenCalledTimes(1);

    // Tercer intento (repetir sobre un usuario ya reiniciado): idempotente, no da error.
    await expect(handler.execute(cmd())).resolves.toBeUndefined();
    expect(userRoleChange.clearMfaEnrollment).toHaveBeenCalledTimes(2);
    expect(audit.recordAdminEvent).toHaveBeenCalledTimes(2);
  });

  it('estado intermedio «Firebase ya limpio y base aun con mfa_enrolled_at»: GetActivationStatusHandler usa Firebase como fuente de verdad y devuelve requiresMfaEnrollment = true desde el primer fallo, y el reintento del administrador deja la base consistente', async () => {
    let profileState = {
      firebaseUid: 'uid-target',
      organizationId: 'org-1',
      requiresPasswordChange: false,
      mfaEnrolledAt: new Date('2026-10-01T12:00:00.000Z') as Date | null,
    };
    let firebaseEnrolledFactors: string[] | null = ['totp'];

    const built = build({ dbFailsOnce: true });
    built.sessions.clearMfaFactors.mockImplementation(async () => {
      firebaseEnrolledFactors = null;
    });
    built.userRoleChange.clearMfaEnrollment.mockImplementation(async () => {
      profileState = { ...profileState, mfaEnrolledAt: null };
    });

    const getActivationStatus = new GetActivationStatusHandler(
      {
        findByFirebaseUid: jest.fn(async () => profileState),
      } as any,
      {
        hasTotpFactor: jest.fn(async () => Array.isArray(firebaseEnrolledFactors) && firebaseEnrolledFactors.includes('totp')),
      },
    );

    // 1) Intento 1: Firebase queda limpio (sin segundo factor), pero la base falla con 503 MFA_RESET_PERSISTENCE_FAILED.
    await expect(built.handler.execute(cmd())).rejects.toBeInstanceOf(MfaResetPersistenceFailedError);
    expect(firebaseEnrolledFactors).toBeNull();
    expect(profileState.mfaEnrolledAt).not.toBeNull();
    // Con Firebase como fuente de verdad, aunque mfa_enrolled_at siga poblado, GetActivationStatusHandler exige enrolar MFA.
    await expect(getActivationStatus.execute(new GetActivationStatusQuery('uid-target'))).resolves.toEqual({
      requiresPasswordChange: false,
      requiresMfaEnrollment: true,
    });

    // 2) Reintento del administrador: repara la base de datos de forma idempotente y mantiene requiresMfaEnrollment = true.
    await expect(built.handler.execute(cmd())).resolves.toBeUndefined();
    expect(firebaseEnrolledFactors).toBeNull();
    expect(profileState.mfaEnrolledAt).toBeNull();
    await expect(getActivationStatus.execute(new GetActivationStatusQuery('uid-target'))).resolves.toEqual({
      requiresPasswordChange: false,
      requiresMfaEnrollment: true,
    });
  });
});
