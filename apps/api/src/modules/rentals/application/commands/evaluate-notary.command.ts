import { IdentityMode, ReniecResult } from '../../domain/notary-result';

export class EvaluateNotaryCommand {
  constructor(
    public readonly id: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion: number,
    /** DEC-ALQ-THIRDPATH-001: casilla de biometrico facial favorable que registra el personal (auditada). */
    public readonly biometricVerified: boolean = false,
    /** TAREA 2 / Punto 1 (Ola 2): verificación de identidad RENIEC unificada en paso 3. */
    public readonly reniecVerified: boolean = false,
    public readonly reniecExceptionReason?: string,
    /** T2 (1-dic-2026): modalidad de verificacion ('NOTARY' | 'RENIEC'); opcional transitoriamente con inferencia. */
    public readonly identityMode?: IdentityMode,
    /** T2 (1-dic-2026): nombre de quien realizo la verificacion RENIEC sin notaria (ej. Jose Pariona). */
    public readonly reniecVerifierName?: string,
    /** T2 (1-dic-2026): resultado del registro de verificacion RENIEC. */
    public readonly reniecResult?: ReniecResult,
    /** T2 (1-dic-2026): indica si se revisaron antecedentes (p. ej. si fallo la app de RENIEC). */
    public readonly backgroundCheckReviewed?: boolean,
    /** Bloque F3 (15-dic-2026): fecha/hora en que el cliente asistiría a la notaría (por defecto ahora / entrega planificada). */
    public readonly attendanceAt?: Date,
  ) {}
}
