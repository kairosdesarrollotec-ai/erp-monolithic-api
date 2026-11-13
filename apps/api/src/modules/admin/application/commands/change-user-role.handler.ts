import { Injectable, Logger } from '@nestjs/common';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { AdminMatrixAuthorizationService } from '../services/admin-matrix-authorization.service';
import { AdministratorGuardService } from '../services/administrator-guard.service';
import { RoleRepositoryPort } from '../ports/role-repository.port';
import { UserRoleChangeRepositoryPort } from '../ports/user-role-change-repository.port';
import { SessionRevocationPort } from '../ports/session-revocation.port';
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
import { ChangeUserRoleCommand } from './change-user-role.command';

/**
 * ADM-01 - Cambiar el rol de un usuario (asignacion empresa/sede). Reglas:
 *  - Solo quien tiene ADMIN.CHANGE_USER_ROLE (por defecto Administrador de Plataforma y Gerencia).
 *  - Nadie cambia su propio rol.
 *  - Gerencia cambia usuarios de TODAS las empresas/sedes donde tiene una asignacion vigente; el Administrador de Plataforma no tiene limite de sede.
 *  - Asignar o quitar PLATFORM_ADMIN solo lo puede hacer otro PLATFORM_ADMIN, y nunca se deja a la organizacion sin uno.
 *  - Nunca se deja a la organizacion sin un administrador por permisos (mismo guard que la baja de asignaciones).
 *  - Cambio y auditoria van en la misma transaccion Serializable; despues del commit se cierra a la fuerza la sesion
 *    del usuario afectado (si el proveedor de identidad falla, el cambio ya es efectivo porque el rol se lee de la base).
 */
@Injectable()
export class ChangeUserRoleHandler {
  private readonly logger = new Logger(ChangeUserRoleHandler.name);

  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly adminAuthorization: AdminMatrixAuthorizationService,
    private readonly userRoleChange: UserRoleChangeRepositoryPort,
    private readonly roles: RoleRepositoryPort,
    private readonly administratorGuard: AdministratorGuardService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly sessions: SessionRevocationPort,
  ) {}

  async execute(command: ChangeUserRoleCommand): Promise<void> {
    const context = await this.workContext.authorize({
      firebaseUid: command.actorFirebaseUid,
      companyId: command.actorCompanyId,
      branchId: command.actorBranchId,
    });
    await this.adminAuthorization.assertAllowed(context.organizationId, context.roleId, 'CHANGE_USER_ROLE', {
      companyId: context.companyId,
      branchId: context.branchId,
    });
    const actorIsPlatformAdmin = context.roleKey === 'PLATFORM_ADMIN';

    const targetFirebaseUid = await this.transactionManager.run(
      async (tx) => {
        const target = await this.userRoleChange.findAssignment(command.assignmentId, context.organizationId, tx);
        if (!target) throw new RoleChangeAssignmentNotFoundError();

        if (target.firebaseUid === command.actorFirebaseUid) throw new CannotChangeOwnRoleError();

        if (!actorIsPlatformAdmin) {
          // Gerencia puede cambiar roles en TODAS las empresas/sedes donde tiene una asignacion vigente (decision 11-nov).
          const actorScopes = await this.userRoleChange.findActiveScopes(command.actorFirebaseUid, context.organizationId, tx);
          const inScope =
            (target.companyId === context.companyId && target.branchId === context.branchId) ||
            actorScopes.some((s) => s.companyId === target.companyId && s.branchId === target.branchId);
          if (!inScope) throw new RoleChangeOutOfScopeError();
        }
        if (!target.active) throw new RoleChangeAssignmentInactiveError();

        const newRole = await this.roles.findById(command.newRoleId, context.organizationId, tx);
        if (!newRole || !newRole.active) throw new RoleNotAssignableError();
        if (newRole.id === target.role.id) throw new RoleUnchangedError();

        const touchesPlatformAdmin = target.role.key === 'PLATFORM_ADMIN' || newRole.key === 'PLATFORM_ADMIN';
        if (touchesPlatformAdmin && !actorIsPlatformAdmin) throw new PlatformAdminRoleRestrictedError();

        if (target.role.key === 'PLATFORM_ADMIN') {
          const activePlatformAdmins = await this.roles.countActiveAssignments(target.role.id, context.organizationId, tx);
          if (activePlatformAdmins <= 1) throw new LastPlatformAdminError();
        }

        const administratorsBefore = await this.administratorGuard.administratorAssignmentIds(context.organizationId, tx);
        await this.userRoleChange.updateAssignmentRole(
          { id: target.id, organizationId: context.organizationId, roleId: newRole.id },
          tx,
        );
        if (administratorsBefore.length > 0) {
          const administratorsAfter = await this.administratorGuard.administratorAssignmentIds(context.organizationId, tx);
          if (administratorsAfter.length === 0) throw new LastAdministratorRoleError();
        }

        await this.auditRepository.recordAdminEvent(
          {
            organizationId: context.organizationId,
            actorUserId: command.actorFirebaseUid,
            targetFirebaseUid: target.firebaseUid,
            action: 'USER_ROLE_CHANGED',
            changes: {
              assignmentId: target.id,
              companyId: target.companyId,
              branchId: target.branchId,
              previousRoleId: target.role.id,
              previousRoleName: target.role.name,
              previousRoleKey: target.role.key,
              newRoleId: newRole.id,
              newRoleName: newRole.name,
              newRoleKey: newRole.key,
              sessionRevoked: true,
            },
          },
          tx,
        );
        return target.firebaseUid;
      },
      { isolationLevel: 'Serializable' },
    );

    try {
      await this.sessions.revokeSessions(targetFirebaseUid);
    } catch (error) {
      this.logger.error('No se pudo cerrar la sesion del usuario tras cambiar su rol', {
        firebaseUid: targetFirebaseUid,
        error,
      });
    }
  }
}
