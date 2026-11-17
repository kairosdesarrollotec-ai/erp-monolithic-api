import type { Prisma } from '@prisma/client';
import type { RoleRef } from '../../../users/domain/worker-role';

export interface RoleChangeAssignmentRecord {
  id: string;
  firebaseUid: string;
  companyId: string;
  branchId: string;
  active: boolean;
  /** Rol vigente de la asignacion (RoleRef {id, name, key}). */
  role: RoleRef;
}

/**
 * Puerto de persistencia del cambio de rol de un usuario (ADM-01). Toda lectura/escritura va acotada por
 * `organizationId`: un id de otra organizacion se comporta como inexistente (IDOR -> 404).
 */
export abstract class UserRoleChangeRepositoryPort {
  abstract findAssignment(
    id: string,
    organizationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<RoleChangeAssignmentRecord | null>;

  /**
   * Empresas/sedes donde el usuario tiene una asignacion VIGENTE (activa y dentro de su vigencia) en la organizacion.
   * Define el alcance de Gerencia al cambiar roles: todas sus sedes activas, no solo la del contexto de trabajo.
   */
  abstract findActiveScopes(
    firebaseUid: string,
    organizationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Array<{ companyId: string; branchId: string }>>;

  /** Cambia el rol de la asignacion (solo `role_id`; la columna enum `role` esta deprecada). Nunca crea ni borra filas. */
  abstract updateAssignmentRole(
    input: { id: string; organizationId: string; roleId: string },
    tx?: Prisma.TransactionClient,
  ): Promise<void>;

  /**
   * Reinicia el enrolamiento MFA del usuario en la base (`mfa_enrolled_at = null`) preservando
   * `requires_password_change` (o creando el perfil con `requiresPasswordChange: false, mfaEnrolledAt: null`
   * si no existia). Idempotente.
   */
  abstract clearMfaEnrollment(
    input: { firebaseUid: string; organizationId: string },
    tx?: Prisma.TransactionClient,
  ): Promise<void>;
}
