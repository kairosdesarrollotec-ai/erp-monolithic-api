import { DomainForbiddenError } from '../../../common/domain/domain-errors';

/**
 * H-SEC-01 (NFR-SEC-001): todo usuario interno con perfil de seguridad
 * (UserProfile) debe autenticarse con segundo factor (MFA) para acceder a los
 * endpoints protegidos de la API, salvo los del propio flujo de activación.
 */
export class MfaRequiredError extends DomainForbiddenError {
  readonly code = 'MFA_REQUIRED';

  constructor() {
    super('Se requiere autenticación de segundo factor (MFA) para acceder a este recurso.');
  }
}
