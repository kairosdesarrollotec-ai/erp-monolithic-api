import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Evaluacion notarial y de identidad.
 * - `biometricVerified`: casilla de biometría facial registrada por el personal (obligatoria true).
 * - `reniecVerified`: casilla de verificación de identidad con RENIEC (obligatoria true, salvo excepción de gerencia).
 * - `reniecExceptionReason`: motivo de excepción para omitir RENIEC (solo permitido con permiso de Gerencia).
 */
export class EvaluateNotaryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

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
}
