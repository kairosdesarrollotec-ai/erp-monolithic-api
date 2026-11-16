import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { UserProfileRepositoryPort } from '../ports/user-profile-repository.port';
import { MfaEnrollmentStatusPort } from '../ports/mfa-enrollment-status.port';
import { GetActivationStatusQuery } from './get-activation-status.query';
import type { ActivationStatus } from '../../domain/activation-status';

/**
 * TR-02: determina si el usuario autenticado debe pasar por la pantalla
 * de activacion (paso 1 cambio de contrasena, paso 2 enrolamiento MFA)
 * antes de llegar al tablero (TR-06).
 *
 * Si el usuario todavia no tiene UserProfile (p.ej. cuentas creadas
 * antes de este modelo), esta exento: se asume que NO requiere activacion -
 * evita bloquear a usuarios existentes por un modelo nuevo.
 *
 * Para los usuarios con UserProfile (MFA obligatorio), Firebase es la fuente
 * de verdad sobre si la cuenta tiene un factor TOTP enrolado: si en Firebase
 * no hay factor TOTP, devuelve `requiresMfaEnrollment: true` aunque
 * `mfa_enrolled_at` siga con valor en la base de datos (p. ej. si fallo la
 * transaccion tras limpiar Firebase en un reinicio de MFA). Si la consulta
 * a Firebase falla, responde 503 (fail-closed: nunca se asume que no hace
 * falta enrolar).
 */
@Injectable()
export class GetActivationStatusHandler {
  constructor(
    private readonly repository: UserProfileRepositoryPort,
    private readonly mfaStatus: MfaEnrollmentStatusPort,
  ) {}

  async execute(query: GetActivationStatusQuery): Promise<ActivationStatus> {
    const profile = await this.repository.findByFirebaseUid(query.firebaseUid);

    if (!profile) {
      return { requiresPasswordChange: false, requiresMfaEnrollment: false };
    }

    let hasTotp: boolean;
    try {
      hasTotp = await this.mfaStatus.hasTotpFactor(query.firebaseUid);
    } catch {
      throw new ServiceUnavailableException({
        code: 'MFA_STATUS_CHECK_UNAVAILABLE',
        detail:
          'No se pudo verificar el estado del segundo factor en el proveedor de identidad. Intenta de nuevo en unos minutos.',
      });
    }

    return {
      requiresPasswordChange: profile.requiresPasswordChange,
      requiresMfaEnrollment: profile.mfaEnrolledAt === null || !hasTotp,
    };
  }
}
