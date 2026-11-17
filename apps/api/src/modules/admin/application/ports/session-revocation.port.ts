/**
 * Puerto hacia el proveedor de identidad para cerrar a la fuerza las sesiones abiertas de un usuario
 * (Firebase Authentication: revocar los refresh tokens; el guard verifica los tokens con `checkRevoked`,
 * asi que el siguiente request del usuario recibe 401 y debe volver a iniciar sesion).
 */
export abstract class SessionRevocationPort {
  abstract revokeSessions(firebaseUid: string): Promise<void>;

  /**
   * Elimina todos los segundos factores (MFA/TOTP) enrolados del usuario en Firebase Authentication
   * (`multiFactor: { enrolledFactors: null }`). Idempotente si el usuario ya no tiene factores.
   */
  abstract clearMfaFactors(firebaseUid: string): Promise<void>;
}
