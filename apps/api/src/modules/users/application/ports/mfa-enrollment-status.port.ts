/**
 * Puerto para consultar en el proveedor de identidad (Firebase Auth)
 * si la cuenta tiene un factor TOTP enrolado (`factorId === 'totp'`).
 */
export abstract class MfaEnrollmentStatusPort {
  abstract hasTotpFactor(firebaseUid: string): Promise<boolean>;
}
