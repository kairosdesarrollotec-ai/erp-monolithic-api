import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { IDENTITY_MODES, IdentityMode, RENIEC_RESULTS, ReniecResult } from '../../../domain/notary-result';

/**
 * Evaluacion notarial y de identidad (paso 3).
 * - `identityMode`: modalidad ('NOTARY' | 'RENIEC'). Opcional transitoriamente mientras la web se actualiza:
 *   si se omite, `biometricVerified: true` asume 'NOTARY'; si viene solo RENIEC o excepcion, asume 'RENIEC'.
 * - Con NOTARY: exige `biometricVerified: true` y al menos una evidencia `BIOMETRIC_SHEET`. No exige RENIEC.
 * - Con RENIEC: prohibido en los 4 modelos de alto riesgo (422 PROHIBITED_VEHICLE_NOTARY_EXEMPTION); exige
 *   `reniecVerified: true` o `reniecExceptionReason` con permiso de Gerencia, y en ambos casos evidencia `RENIEC_RECORD`.
 * - Registro sin notaria (opcionales en esta entrega): `reniecVerifierName`, `reniecResult`, `backgroundCheckReviewed`.
 */
export class EvaluateNotaryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional()
  @IsIn(IDENTITY_MODES, { message: `identityMode must be one of: ${IDENTITY_MODES.join(', ')}` })
  identityMode?: IdentityMode;

  @IsOptional()
  @IsBoolean()
  biometricVerified?: boolean;

  @IsOptional()
  @IsBoolean()
  reniecVerified?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reniecExceptionReason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  reniecVerifierName?: string;

  @IsOptional()
  @IsIn(RENIEC_RESULTS, { message: `reniecResult must be one of: ${RENIEC_RESULTS.join(', ')}` })
  reniecResult?: ReniecResult;

  @IsOptional()
  @IsBoolean()
  backgroundCheckReviewed?: boolean;

  /** Bloque F3 (15-dic-2026): fecha/hora ISO-8601 en que el cliente asistiría a la notaría (por defecto ahora). */
  @IsOptional()
  @IsISO8601()
  attendanceAt?: string;
}
