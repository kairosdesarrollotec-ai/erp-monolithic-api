import {
  DomainConflictError,
  DomainError,
  DomainForbiddenError,
  DomainNotFoundError,
  DomainPreconditionError,
  DomainServiceUnavailableError,
  DomainUnprocessableError,
} from '../../../common/domain/domain-errors';

export class ReturnNotFoundError extends DomainNotFoundError {
  readonly code = 'RETURN_NOT_FOUND';

  constructor(id?: string) {
    super(id ? `Devolución ${id} no encontrada.` : 'Devolución no encontrada.');
  }
}

export class ReturnEvidenceNotFoundError extends DomainNotFoundError {
  readonly code = 'RETURN_EVIDENCE_NOT_FOUND';

  constructor(id?: string) {
    super(id ? `Evidencia ${id} no encontrada.` : 'Evidencia no encontrada.');
  }
}

export class ReturnVersionConflictError extends DomainPreconditionError {
  readonly code = 'RETURN_VERSION_CONFLICT';

  constructor() {
    super('La devolución fue modificada por otra operación - vuelve a cargarla.');
  }
}

export class ReturnStateConflictError extends DomainConflictError {
  readonly code = 'RETURN_STATE_CONFLICT';

  constructor(action: string, status: string, reason?: string) {
    super(reason ?? `No se puede ${action} una devolución en estado ${status}.`);
  }
}

export class InvalidReturnStateTransitionError extends DomainConflictError {
  readonly code = 'INVALID_RETURN_STATE_TRANSITION';

  constructor(from: string, to: string) {
    super(`Transición no permitida de ${from} a ${to}.`);
  }
}

export class ReturnScopeForbiddenError extends DomainForbiddenError {
  readonly code = 'RETURN_SCOPE_FORBIDDEN';

  constructor() {
    super('La devolución no pertenece al contexto de trabajo del usuario.');
  }
}

export class TechnicalDamageRequiresExternalReportError extends DomainUnprocessableError {
  readonly code = 'TECHNICAL_DAMAGE_REQUIRES_EXTERNAL_REPORT';

  constructor() {
    super(
      'Todo daño técnico requiere la referencia del informe externo pericial de Motrix — no existe tarifario ni cálculo interno (BR-DEV-006).',
    );
  }
}

export class UnknownCosmeticZoneError extends DomainUnprocessableError {
  readonly code = 'UNKNOWN_COSMETIC_ZONE';

  constructor(zone: string) {
    super(
      `La zona "${zone}" no corresponde al tarifario oficial de daños estéticos por paño (BDD Tabla 9.6.1).`,
    );
  }
}

/** TDD-DEV-001 §11.4: INCIDENT_STILL_OPEN responde 422 (regla de negocio no satisfecha). */
export class ActiveIncidentsBlockCloseError extends DomainUnprocessableError {
  readonly code = 'INCIDENT_STILL_OPEN';

  constructor(openIncidents: readonly string[] = []) {
    super(
      'No se puede liberar la garantía ni cerrar la devolución: existen incidencias pendientes de resolución o derivadas a vía legal.',
      openIncidents.length > 0 ? { openIncidents: [...openIncidents] } : undefined,
    );
  }
}

/**
 * BR-DEV-011 (respuesta de negocio 22-oct-2026): los dias de paralizacion se cuentan desde que se CIERRA la devolucion
 * (estado CERRADA, `closedAt`). Mientras la devolucion no este cerrada el reloj no corre: no hay cargo ni alerta.
 */
export class ImmobilizationClockNotStartedError extends DomainUnprocessableError {
  readonly code = 'IMMOBILIZATION_CLOCK_NOT_STARTED';

  constructor() {
    super(
      'El reloj de paralización arranca al CERRAR la devolución (BR-DEV-011); esta devolución aún no está cerrada, por lo que todavía no corre ningún día de paralización.',
    );
  }
}

export class ImmobilizationPeriodNotElapsedError extends DomainUnprocessableError {
  readonly code = 'IMMOBILIZATION_PERIOD_NOT_ELAPSED';

  constructor() {
    super(
      'Han transcurrido menos de 24 horas naturales desde el cierre de la devolución sin respuesta del cliente; aún no corresponde el cargo por inmovilización (BR-DEV-011).',
    );
  }
}

export class RentalAlreadyHasActiveReturnError extends DomainConflictError {
  readonly code = 'RENTAL_ALREADY_HAS_ACTIVE_RETURN';

  constructor(rentalId: string) {
    super(`El alquiler ${rentalId} ya cuenta con un expediente de devolución en curso.`);
  }
}

export class RentalNotReturnableError extends DomainConflictError {
  readonly code = 'RENTAL_NOT_RETURNABLE';

  constructor(status: string) {
    super(
      status === 'EXTENSION_PENDING'
        ? 'No se puede iniciar la devolución: el alquiler tiene una ampliación pendiente. Autorízala o recházala primero.'
        : `No se puede iniciar devolución para un alquiler en estado ${status}. Debe estar en ACTIVE o RETURN_IN_PROGRESS.`,
    );
  }
}

export class ReturnRoleNotAllowedError extends DomainForbiddenError {
  readonly code = 'ROLE_NOT_ALLOWED';

  constructor(role: string, action: string) {
    super(`El rol ${role} no tiene permiso para realizar la acción ${action} sobre una Devolución.`);
  }
}

export class ReturnRentalNotFoundError extends DomainNotFoundError {
  readonly code = 'RENTAL_NOT_FOUND';

  constructor(rentalId?: string) {
    super(rentalId ? `Alquiler ${rentalId} no encontrado en la empresa/sede.` : 'Alquiler no encontrado en la empresa/sede.');
  }
}

/** H-D3 (10-dic-2026): cuando DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION=true exige notificar al titular antes de cerrar. */
export class HolderNotificationRequiredError extends DomainUnprocessableError {
  readonly code = 'HOLDER_NOTIFICATION_REQUIRED';

  constructor() {
    super(
      'La devolución fue entregada por un tercero y requiere registrar la notificación formal al titular antes de cerrar.',
    );
  }
}

export class ReturnDamageNotFoundError extends DomainNotFoundError {
  readonly code = 'RETURN_DAMAGE_NOT_FOUND';

  constructor(damageId: string) {
    super(`El daño ${damageId} no pertenece a esta devolución.`);
  }
}

export class InvalidAestheticDamageError extends DomainUnprocessableError {
  readonly code = 'INVALID_AESTHETIC_DAMAGE';

  constructor() {
    super(
      'Un daño estético se valora únicamente con el tarifario por paño; no admite referencia a informe externo (BR-DEV-006).',
    );
  }
}

export class MissingReturnEvidenceError extends DomainUnprocessableError {
  readonly code = 'MISSING_REQUIRED_EVIDENCE';

  constructor(missingDetails: string[]) {
    super(
      `No se puede completar la inspección: falta evidencia obligatoria del checklist de retorno (BR-DEV-009). ${missingDetails.join('; ')}.`,
      { missing: missingDetails },
    );
  }
}

export class ReturnChecklistPhotoLimitExceededError extends DomainUnprocessableError {
  readonly code = 'CHECKLIST_PHOTO_LIMIT_EXCEEDED';

  constructor(max: number, currentCount: number = max) {
    super(
      `El checklist de retorno ya tiene ${currentCount} fotos registradas (máximo permitido: ${max}). Las zonas de documentos y controles (ALCOHOL_TEST, MTC, BIOMETRIC_SHEET, RENIEC_RECORD, FUEL_LEVEL, ODOMETER) no cuentan para este tope. Elimina una foto del checklist antes de subir otra.`,
      { currentCount, max },
    );
  }
}

export class ReturnVideoLimitReachedError extends DomainUnprocessableError {
  readonly code = 'CHECKLIST_VIDEO_LIMIT_EXCEEDED';

  constructor(max: number) {
    super(`El checklist de retorno ya tiene los ${max} videos permitidos (BR-INS-002/003). Elimina uno antes de subir otro.`, { max });
  }
}

export const ReturnChecklistVideoLimitExceededError = ReturnVideoLimitReachedError;

export class ReturnEvidenceVideoTooShortError extends DomainUnprocessableError {
  readonly code = 'EVIDENCE_VIDEO_TOO_SHORT';

  constructor(durationSeconds: number, minSeconds: number) {
    super(
      `El video duró ${Math.floor(Math.max(0, durationSeconds) / 60)}:${String(Math.floor(Math.max(0, durationSeconds)) % 60).padStart(2, '0')}; el mínimo es ${Math.floor(minSeconds / 60)}:${String(minSeconds % 60).padStart(2, '0')} (${minSeconds} s).`,
      { durationSeconds, minSeconds },
    );
  }
}

export class MissingResponsibilityDocumentError extends DomainUnprocessableError {
  readonly code = 'MISSING_RESPONSIBILITY_DOCUMENT';

  constructor(detail?: string) {
    super(
      detail ??
        'No se puede completar la inspección: falta el documento de responsabilidad firmado por quien devuelve el vehículo (BR-DEV-009, DAT-DEV-005, EX-DEV-001).',
    );
  }
}

export class InvalidImmobilizationChargeError extends DomainUnprocessableError {
  readonly code = 'INVALID_IMMOBILIZATION_CHARGE';

  constructor(detail: string) {
    super(detail);
  }
}

export class InvalidFinancialSettlementError extends DomainUnprocessableError {
  readonly code = 'INVALID_FINANCIAL_SETTLEMENT';

  constructor(detail: string) {
    super(detail);
  }
}

export class DepositReturnVoucherRequiredError extends DomainUnprocessableError {
  readonly code = 'DEPOSIT_RETURN_VOUCHER_REQUIRED';

  constructor() {
    super(
      'No se puede liquidar la garantía: falta adjuntar el voucher de devolución firmado en el expediente del alquiler.',
    );
  }
}

export class ReturnDepositAlreadySettledError extends DomainConflictError {
  readonly code = 'DEPOSIT_ALREADY_SETTLED';

  constructor(status: string) {
    super(`La garantía del alquiler ya fue liquidada (estado ${status}).`);
  }
}

export class InvalidReturnEvidenceError extends DomainError {
  readonly code = 'INVALID_RETURN_EVIDENCE';
  readonly httpStatus = 400;

  constructor(detail: string, extra?: Record<string, unknown>) {
    super(detail, extra);
  }
}

export class ReturnStorageUnavailableError extends DomainServiceUnavailableError {
  readonly code = 'EVIDENCE_STORAGE_UNAVAILABLE';

  constructor() {
    super('Almacenamiento de evidencia no configurado (variables de entorno GCS faltantes).', { retryable: true });
  }
}

/** DEV-01 / BR-DEV-004: el recordatorio previo aún no existe (el scheduler lo genera 3 h antes de la hora pactada). */
export class ReturnReminderNotFoundError extends DomainNotFoundError {
  readonly code = 'RETURN_REMINDER_NOT_FOUND';

  constructor(returnId?: string) {
    super(
      returnId
        ? `La devolución ${returnId} aún no tiene un recordatorio generado (se genera 3 horas antes de la hora pactada).`
        : 'La devolución aún no tiene un recordatorio generado.',
    );
  }
}

export class ReturnReminderAlreadySentError extends DomainConflictError {
  readonly code = 'RETURN_REMINDER_ALREADY_SENT';

  constructor() {
    super('El recordatorio de esta devolución ya fue registrado como enviado.');
  }
}

export class ReturnReminderVersionConflictError extends DomainPreconditionError {
  readonly code = 'RETURN_REMINDER_VERSION_CONFLICT';

  constructor() {
    super('El recordatorio fue modificado por otra operación - vuelve a cargarlo.');
  }
}

export class InvalidReturnReminderResultError extends DomainUnprocessableError {
  readonly code = 'INVALID_RETURN_REMINDER_RESULT';

  constructor(detail: string) {
    super(detail);
  }
}

/** DEC-ALQ-COMPANY-DRIVER-004: alquiler con conductor de la empresa = sin garantia; no hay nada que reembolsar ni retener. */
export class ReturnNoDepositToSettleError extends DomainUnprocessableError {
  readonly code = 'RETURN_NO_DEPOSIT_TO_SETTLE';

  constructor() {
    super('El alquiler es con conductor de la empresa: no tiene garantia, por lo que no hay reembolso ni retencion. Use 0 en refundAmount y retainedAmount.');
  }
}

/** Fiorella 2026-10-16 (DEV-03): alcoholímetro desfavorable = check "no cumple rango" + foto de la prueba OBLIGATORIA. */
/** 16-dic-2026 (reunion Fiorella): el alcolimetro de la devolucion tambien exige video, igual que en la entrega. */
export class AlcoholTestVideoRequiredError extends DomainUnprocessableError {
  readonly code = 'ALCOHOL_TEST_VIDEO_REQUIRED';

  constructor() {
    super(
      'El video de la prueba de alcolímetro es obligatorio en la devolución (video/mp4 o video/webm en zona ALCOHOL_TEST). Súbelo antes de registrar el resultado.',
    );
  }
}

export class AlcoholTestPhotoRequiredError extends DomainUnprocessableError {
  readonly code = 'ALCOHOL_TEST_PHOTO_REQUIRED';

  constructor() {
    super(
      'Un alcolímetro desfavorable (no cumple el rango) exige la foto de la prueba como evidencia (zona ALCOHOL_TEST). Súbela antes de registrar el resultado.',
    );
  }
}

/** DEC-DEV-LATE-CHARGE-002: el cargo manual por retraso solo procede si la devolución superó la tolerancia. */
export class InvalidLateChargeError extends DomainUnprocessableError {
  readonly code = 'INVALID_LATE_CHARGE';

  constructor(detail: string) {
    super(detail);
  }
}

/** DEC-DEV-FUEL-PENALTY-001: ajuste manual de penalidad por combustible. */
export class InvalidFuelPenaltyError extends DomainUnprocessableError {
  readonly code = 'INVALID_FUEL_PENALTY';

  constructor(detail: string) {
    super(detail);
  }
}

/** DEV-05 / PD-07: zona o marca fuera del catalogo, zona repetida o lista vacia en `POST /returns/{id}/zone-marks`. */
export class InvalidZoneMarkError extends DomainUnprocessableError {
  readonly code = 'INVALID_ZONE_MARK';

  constructor(detail: string) {
    super(detail);
  }
}

/** DEC-DEV-REPORT-001 (23-oct-2026): El informe mecánico/Motrix debe ser aceptado por el cliente antes de cerrar. */
export class MechanicReportNotAcceptedError extends DomainUnprocessableError {
  readonly code = 'MECHANIC_REPORT_NOT_ACCEPTED';

  constructor() {
    super(
      'La devolución registra daños: la inmovilización exige que el cliente acepte el informe mecánico/Motrix antes de cerrar el expediente.',
    );
  }
}

/** DEC-DEV-OFFLINE-001 (23-oct-2026): No se puede cerrar con cambios pendientes de sincronización offline. */
export class ReturnOfflineChangesPendingError extends DomainUnprocessableError {
  readonly code = 'RETURN_OFFLINE_CHANGES_PENDING';

  constructor() {
    super(
      'No se puede cerrar la devolución mientras existan cambios pendientes de sincronización offline. Sincroniza todos los datos primero.',
    );
  }
}

/** HU-03 (SC-DEV-004.01, EX-DEV-001): la verificación de identidad es obligatoria en recepción provisional. */
export class ReturnIdentityRequiredError extends DomainUnprocessableError {
  readonly code = 'RETURN_IDENTITY_REQUIRED';

  constructor(detail?: string) {
    super(
      detail ??
        'La verificación de identidad de quien entrega el vehículo es obligatoria antes de completar la recepción provisional.',
    );
  }
}

/**
 * DEC-FLT-FUEL-001 (07-nov-2026): si hay faltante de combustible en la devolución
 * y el vehículo no tiene configurado el precio por línea en Flota, se bloquea el cierre financiero.
 */
export class FuelPenaltyPerLineRequiredError extends DomainUnprocessableError {
  readonly code = 'FUEL_PENALTY_PER_LINE_REQUIRED';

  constructor(message = 'Configura el precio por línea de combustible en Flota para este vehículo.') {
    super(message);
  }
}


/** BR-DEV-GAR-004: faltan respuestas de puntos manuales al completar la revisión previa de garantía. */
export class DepositReviewIncompleteError extends DomainUnprocessableError {
  readonly code = 'DEPOSIT_REVIEW_INCOMPLETE';

  constructor(missing: string[]) {
    super(`Faltan responder puntos manuales de la revisión de garantía: ${missing.join(', ')}.`, { missing });
  }
}

/** BR-DEV-GAR-003: algún punto automático no está conforme (no se puede completar la revisión). */
export class DepositReviewAutomaticChecksFailedError extends DomainUnprocessableError {
  readonly code = 'DEPOSIT_REVIEW_AUTOMATIC_CHECKS_FAILED';

  constructor(failed: string[]) {
    super(`Hay puntos automáticos sin cumplir: ${failed.join(', ')}.`, { failed });
  }
}

/** BR-DEV-GAR-006: un punto manual marcado "Aplica" no tiene su deducción registrada. */
export class ManualDeductionRequiredError extends DomainUnprocessableError {
  readonly code = 'MANUAL_DEDUCTION_REQUIRED';

  constructor(checks: string[]) {
    super(`Registra la deducción de los puntos marcados como aplicables: ${checks.join(', ')}.`, { checks });
  }
}

/** BR-DEV-GAR-006: la deducción manual es inválida o supera la garantía depositada restante. */
export class InvalidManualDeductionError extends DomainUnprocessableError {
  readonly code = 'INVALID_MANUAL_DEDUCTION';

  constructor(detail: string) {
    super(detail);
  }
}

/** BR-DEV-GAR-004: el cierre financiero exige la revisión previa de garantía completada y conforme. */
export class DepositReviewRequiredError extends DomainUnprocessableError {
  readonly code = 'DEPOSIT_REVIEW_REQUIRED';

  constructor() {
    super('Antes del cierre financiero se debe completar la revisión previa de la garantía.');
  }
}
