import { Injectable, Logger } from '@nestjs/common';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { DomainError } from '../../../../common/domain/domain-errors';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { AdminMatrixAuthorizationService } from '../services/admin-matrix-authorization.service';
import { UserRoleChangeRepositoryPort } from '../ports/user-role-change-repository.port';
import { SessionRevocationPort } from '../ports/session-revocation.port';
import {
  CannotResetOwnMfaError,
  MfaResetAssignmentInactiveError,
  MfaResetIdentityProviderError,
  MfaResetOutOfScopeError,
  MfaResetPersistenceFailedError,
  RoleChangeAssignmentNotFoundError,
} from '../../domain/user-role-change-errors';
import { ResetUserMfaCommand } from './reset-user-mfa.command';

/**
 * ADM-01 / REQ-VR-03 - Reiniciar el autenticador (MFA) de un usuario. Reglas (BR-ADM-PROP-01 a 06):
 *  - Solo quien tiene ADMIN.RESET_USER_MFA (por defecto Administracion, Gerencia y PLATFORM_ADMIN).
 *  - Nadie puede reiniciar su propio autenticador (BR-ADM-PROP-05).
 *  - Quien no es PLATFORM_ADMIN solo reinicia usuarios de empresas/sedes donde tiene asignacion vigente.
 *  - Orden y atomicidad:
 *    1) Primero limpia el segundo factor en Firebase (`clearMfaFactors`) y revoca los refresh tokens (`revokeSessions`).
 *       Si Firebase falla, lanza `MfaResetIdentityProviderError` (503) sin modificar la base ni registrar auditoria.
 *    2) Solo si Firebase tuvo exito, ejecuta una transaccion Serializable que pone `mfa_enrolled_at = null` en `user_profiles`
 *       y registra el evento de auditoria `USER_MFA_RESET` (sin guardar ningun secreto anterior).
 *    3) Si la base falla despues de que Firebase tuvo exito, lanza `MfaResetPersistenceFailedError` (503) indicando al
 *       administrador que reintente. La operacion es idempotente: repetirla no da error aunque Firebase ya no tenga factor
 *       o `mfa_enrolled_at` ya sea `null`.
 */
@Injectable()
export class ResetUserMfaHandler {
  private readonly logger = new Logger(ResetUserMfaHandler.name);

  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly adminAuthorization: AdminMatrixAuthorizationService,
    private readonly userRoleChange: UserRoleChangeRepositoryPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly sessions: SessionRevocationPort,
  ) {}

  async execute(command: ResetUserMfaCommand): Promise<void> {
    const context = await this.workContext.authorize({
      firebaseUid: command.actorFirebaseUid,
      companyId: command.actorCompanyId,
      branchId: command.actorBranchId,
    });
    await this.adminAuthorization.assertAllowed(context.organizationId, context.roleId, 'RESET_USER_MFA', {
      companyId: context.companyId,
      branchId: context.branchId,
    });
    const actorIsPlatformAdmin = context.roleKey === 'PLATFORM_ADMIN';

    const target = await this.userRoleChange.findAssignment(command.assignmentId, context.organizationId);
    if (!target) throw new RoleChangeAssignmentNotFoundError();

    if (target.firebaseUid === command.actorFirebaseUid) throw new CannotResetOwnMfaError();

    if (!actorIsPlatformAdmin) {
      const actorScopes = await this.userRoleChange.findActiveScopes(command.actorFirebaseUid, context.organizationId);
      const inScope =
        (target.companyId === context.companyId && target.branchId === context.branchId) ||
        actorScopes.some((s) => s.companyId === target.companyId && s.branchId === target.branchId);
      if (!inScope) throw new MfaResetOutOfScopeError();
    }
    if (!target.active) throw new MfaResetAssignmentInactiveError();

    try {
      await this.sessions.clearMfaFactors(target.firebaseUid);
      await this.sessions.revokeSessions(target.firebaseUid);
    } catch (error) {
      this.logger.error('No se pudo limpiar el segundo factor o revocar sesiones en Firebase al reiniciar MFA', {
        firebaseUid: target.firebaseUid,
        error,
      });
      throw new MfaResetIdentityProviderError();
    }

    try {
      await this.transactionManager.run(
        async (tx) => {
          const currentTarget = await this.userRoleChange.findAssignment(command.assignmentId, context.organizationId, tx);
          if (!currentTarget) throw new RoleChangeAssignmentNotFoundError();
          if (!currentTarget.active) throw new MfaResetAssignmentInactiveError();

          await this.userRoleChange.clearMfaEnrollment(
            { firebaseUid: currentTarget.firebaseUid, organizationId: context.organizationId },
            tx,
          );

          await this.auditRepository.recordAdminEvent(
            {
              organizationId: context.organizationId,
              actorUserId: command.actorFirebaseUid,
              targetFirebaseUid: currentTarget.firebaseUid,
              action: 'USER_MFA_RESET',
              changes: {
                assignmentId: currentTarget.id,
                companyId: currentTarget.companyId,
                branchId: currentTarget.branchId,
                roleId: currentTarget.role.id,
                roleName: currentTarget.role.name,
                roleKey: currentTarget.role.key,
                sessionRevoked: true,
                mfaFactorsCleared: true,
              },
            },
            tx,
          );
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (error instanceof DomainError) {
        throw error;
      }
      this.logger.error(
        'Se limpio el segundo factor en Firebase pero fallo el registro en la base de datos al reiniciar MFA',
        {
          firebaseUid: target.firebaseUid,
          error,
        },
      );
      throw new MfaResetPersistenceFailedError();
    }
  }
}
