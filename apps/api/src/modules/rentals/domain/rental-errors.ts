import {
  DomainBadRequestError,
  DomainError,
  DomainConflictError,
  DomainForbiddenError,
  DomainNotFoundError,
  DomainPreconditionError,
  DomainUnprocessableError,
} from '../../../common/domain/domain-errors';
import { RentalStatus } from './rental-status';
import { formatVideoTooShortMessage } from '../../../common/domain/upload-rules';

export class RentalVersionConflictError extends DomainPreconditionError {
  readonly code = 'RENTAL_VERSION_CONFLICT';

  constructor() {
    super('El alquiler fue modificado por otra operacion - vuelve a cargarlo.');
  }
}

export class ContractVariantDriverConflictError extends DomainBadRequestError {
  readonly code = 'CONTRACT_VARIANT_DRIVER_CONFLICT';

  constructor() {
    super(
      'withCompanyDriver (servicio de conductor ofrecido por la empresa) y el alias deprecado withDriver ' +
        'se enviaron con valores distintos. Envie solo withCompanyDriver; no lo confunda con el conductor ' +
        'distinto del titular (BR-ALQ-015).',
    );
  }
}

export class RentalStateConflictError extends DomainConflictError {
  readonly code = 'RENTAL_STATE_CONFLICT';

  constructor(action: string, status: RentalStatus) {
    super(`No se puede ${action} un alquiler en estado ${status}.`);
  }
}

export class InvalidRentalStateTransitionError extends DomainConflictError {
  readonly code = 'INVALID_RENTAL_STATE_TRANSITION';

  constructor(from: RentalStatus, to: RentalStatus) {
    super(`Transicion no permitida de ${from} a ${to}.`);
  }
}

export class RentalScopeForbiddenError extends DomainForbiddenError {
  readonly code = 'RENTAL_SCOPE_FORBIDDEN';

  constructor() {
    super('El alquiler no pertenece al contexto de trabajo del usuario.');
  }
}

export class AlcoholTestUnfavorableError extends DomainUnprocessableError {
  readonly code = 'ALCOHOL_TEST_UNFAVORABLE';

  constructor(result: string) {
    super(`Prueba de alcolimetro no superada (${result}). La entrega queda cancelada por tolerancia cero (BR-ALQ-005).`);
  }
}

/** Decisión de negocio 28-oct #6 (H-21): el resultado del alcolímetro es obligatorio antes de entregar el vehículo. */
export class AlcoholTestRequiredError extends DomainUnprocessableError {
  readonly code = 'ALCOHOL_TEST_REQUIRED';

  constructor() {
    super('El resultado del alcolímetro es obligatorio antes de entregar el vehículo. Regístralo en la etapa de validaciones.');
  }
}

/** Decisión de negocio 28-oct #8 (H-24): todo alquiler debe tener fecha de devolución prevista al entregarse. */
export class ExpectedEndDateRequiredError extends DomainUnprocessableError {
  readonly code = 'EXPECTED_END_DATE_REQUIRED';

  constructor() {
    super('El alquiler necesita una fecha de devolución prevista antes de entregar el vehículo.');
  }
}

export class NotaryExceptionRequiresApprovalError extends DomainForbiddenError {
  readonly code = 'NOTARY_EXCEPTION_REQUIRES_APPROVAL';

  constructor() {
    super('La excepcion notarial requiere aprobacion gerencial explicita (BR-ALQ-004).');
  }
}

export class MissingDeliveryEvidenceError extends DomainUnprocessableError {
  readonly code = 'MISSING_REQUIRED_EVIDENCE';

  constructor(missingDetails: string[]) {
    super(
      `No se puede completar la entrega: falta completar la evidencia obligatoria (${missingDetails.join(', ')}).`,
      {
        violations: missingDetails.map((item) => ({
          field: 'evidence',
          rule: 'BR-INS-003/004',
          missing: item,
        })),
      },
    );
  }
}

export class ProhibitedVehicleNotaryExemptionError extends DomainUnprocessableError {
  readonly code = 'PROHIBITED_VEHICLE_NOTARY_EXEMPTION';

  constructor(model: string) {
    super(`El vehículo modelo ${model} tiene prohibición absoluta de excepción notarial. Requiere trámite notarial obligatorio.`);
  }
}

export class ExtensionAdvanceNoticeError extends DomainUnprocessableError {
  readonly code = 'EXTENSION_ADVANCE_NOTICE_REQUIRED';

  constructor() {
    super('La ampliación debe solicitarse con al menos 12 horas de anticipación al vencimiento actual del alquiler.');
  }
}

export class ExtensionBlockedByBreachError extends DomainUnprocessableError {
  readonly code = 'EXTENSION_BLOCKED_BY_BREACH';

  constructor() {
    super('El alquiler tiene una falta grave registrada: el cliente está en riesgo alto (semáforo rojo) y no se le puede aprobar otra ampliación. Solo corresponde la devolución.');
  }
}

export class ExtensionMaxDurationError extends DomainUnprocessableError {
  readonly code = 'EXTENSION_MAX_DURATION_EXCEEDED';

  constructor() {
    super('La ampliación no puede exceder 3 días consecutivos (1 día si es por horas) sin firmar un nuevo contrato.');
  }
}

export class ExtensionNotPendingError extends DomainConflictError {
  readonly code = 'EXTENSION_NOT_PENDING';

  constructor(status: string) {
    super(`No se puede resolver la ampliacion: se encuentra en estado ${status}, no PENDING.`);
  }
}

export class VehicleUnavailableForExtensionError extends DomainUnprocessableError {
  readonly code = 'VEHICLE_UNAVAILABLE_FOR_EXTENSION';

  constructor() {
    super('El vehiculo tiene otro compromiso (reserva o alquiler) que impide autorizar la ampliacion.');
  }
}

/**
 * BDD-ALQ-001.md 21.1 DT-ALQ-05 / SDD-DEV-001.md 12.1 - un cliente en
 * semaforo ROJO queda bloqueado para nuevas operaciones (BR-DEV-008: sin
 * rehabilitacion). El AMBAR ("cliente observado") NO bloquea: sigue siendo
 * cliente activo (Ficha AS-IS Alquiler, seccion 7).
 */
export class CustomerBlockedError extends DomainUnprocessableError {
  readonly code = 'CUSTOMER_BLOCKED';

  /** V-25: el mensaje nombra la operación bloqueada (alquiler por defecto; reserva al reservar/confirmar). */
  constructor(operation: 'alquiler' | 'reserva' = 'alquiler') {
    super(`El cliente esta en estado ROJO y no puede iniciar un nuevo ${operation}.`);
  }
}

export type VehicleNotAvailableReason = 'STATUS' | 'BRANCH' | 'COMMITMENT_OVERLAP';

/** SDD-KAIROS 12.6 - VEHICLE_NOT_AVAILABLE (409): solapamiento o vehiculo no disponible. */
export class VehicleNotAvailableForRentalError extends DomainConflictError {
  readonly code = 'VEHICLE_NOT_AVAILABLE';

  constructor(reason: VehicleNotAvailableReason, detail: string) {
    super(detail, { reason });
  }
}

/** El inquiryId indicado no existe en la empresa del contexto de trabajo. */
export class RentalInquiryNotFoundError extends DomainNotFoundError {
  readonly code = 'INQUIRY_NOT_FOUND';

  constructor() {
    super('La consulta indicada no existe en esta empresa.');
  }
}

/** DEC-ALQ-COMPANY-DRIVER-004: con conductor de la empresa no se exige ni cobra garantia. */
export class DepositNotApplicableWithCompanyDriverError extends DomainUnprocessableError {
  readonly code = 'DEPOSIT_NOT_APPLICABLE_WITH_COMPANY_DRIVER';

  constructor() {
    super(
      'Con conductor de la empresa no se exige ni se cobra garantia (la responsabilidad recae en el conductor). ' +
        'Omita depositAmount/depositCurrency.',
    );
  }
}

/** DEC-ALQ-OWN-DRIVER-005: persona NATURAL con conductor propio distinto del titular no esta permitido. */
export class NaturalPersonOwnDriverNotAllowedError extends DomainUnprocessableError {
  readonly code = 'NATURAL_PERSON_OWN_DRIVER_NOT_ALLOWED';

  constructor() {
    super(
      'Una persona natural no puede alquilar con conductor propio distinto del titular: conduce quien alquila ' +
        'o se solicita el conductor de la empresa. Solo la persona juridica puede autorizar un conductor propio (con adenda).',
    );
  }
}

/** DEC-ALQ-OWN-DRIVER-005: el tipo de titular (natural/juridica) no se pudo determinar. */
export class RentalHolderTypeRequiredError extends DomainUnprocessableError {
  readonly code = 'HOLDER_TYPE_REQUIRED';

  constructor() {
    super('Indique holderType (NATURAL o LEGAL): el alquiler aun no tiene contrato formalizado con tipo de titular.');
  }
}

export class RentalHolderTypeMismatchError extends DomainUnprocessableError {
  readonly code = 'HOLDER_TYPE_MISMATCH';

  constructor(contractHolderType: string) {
    super(`holderType no coincide con el del contrato formalizado (${contractHolderType}).`);
  }
}

/** DEC-ALQ-OWN-DRIVER-005: el conductor autorizado de persona juridica exige la adenda firmada. */
export class AuthorizedDriverAddendumRequiredError extends DomainBadRequestError {
  readonly code = 'ADDENDUM_DOCUMENT_REQUIRED';

  constructor() {
    super('El conductor autorizado de una persona juridica firma una adenda: indique addendumDocumentRef.');
  }
}

/** BDD ALQ-P03 / Ficha AS-IS (excepcion de conductor): el acompanante autorizado es una excepcion de persona NATURAL. */
export class CompanionNotApplicableForLegalHolderError extends DomainUnprocessableError {
  readonly code = 'COMPANION_NOT_APPLICABLE_FOR_LEGAL_HOLDER';

  constructor() {
    super(
      'El acompanante autorizado aplica a persona natural. En persona juridica el conductor propio se registra ' +
        'como conductor autorizado con su adenda (register-authorized-driver).',
    );
  }
}

export class CompanionReasonRequiredError extends DomainBadRequestError {
  readonly code = 'COMPANION_REASON_REQUIRED';

  constructor() {
    super('Indique el motivo por el que el titular no puede firmar (p. ej. licencia no vigente en Peru).');
  }
}

export class RentalDriverAlreadyRegisteredError extends DomainConflictError {
  readonly code = 'RENTAL_DRIVER_ALREADY_REGISTERED';

  constructor() {
    super('El cliente ya esta registrado como conductor autorizado de este alquiler.');
  }
}

/** El conductor autorizado solo se registra antes de la entrega (despues seria un conductor no aprobado: incidencia). */
export class RentalDriverRegistrationClosedError extends DomainConflictError {
  readonly code = 'RENTAL_DRIVER_REGISTRATION_CLOSED';

  constructor(status: string) {
    super(
      `No se puede registrar un conductor autorizado con el alquiler en estado ${status}. Si otra persona condujo sin ` +
        'autorizacion, registre una incidencia UNAUTHORIZED_DRIVER.',
    );
  }
}

/** Respuesta de Fiorella 16-oct-2026: la licencia no se guarda, solo se exige el check "licencia vigente verificada". */
export class LicenseVerificationRequiredError extends DomainUnprocessableError {
  readonly code = 'LICENSE_VERIFICATION_REQUIRED';

  constructor(who: 'COMPANION' | 'DRIVER') {
    super(
      who === 'COMPANION'
        ? 'Confirme que verifico la licencia vigente del acompanante (companionLicenseVerified).'
        : 'Confirme que verifico la licencia vigente del conductor real (driverLicenseVerified).',
    );
  }
}

/** Con acompanante firmante hay que registrar tambien al conductor real (parte DRIVER). */
export class CompanionDriverMustDifferError extends DomainUnprocessableError {
  readonly code = 'COMPANION_DRIVER_MUST_DIFFER';

  constructor() {
    super('El acompanante firma como responsable y no conduce: indique como conductor real a otra persona.');
  }
}

/** Maximo de acompanantes = capacidad de pasajeros del vehiculo (campo de Flota). */
export class CompanionPassengerCapacityExceededError extends DomainUnprocessableError {
  readonly code = 'COMPANION_PASSENGER_CAPACITY_EXCEEDED';

  constructor(capacity: number) {
    super(`El vehiculo admite como maximo ${capacity} acompanante(s) (capacidad de pasajeros).`);
  }
}

/** DEC-ALQ-DRIVERRATE-001: la tarifa diaria solo aplica a alquileres con contrato de conductor de la empresa. */
export class CompanyDriverRateNotApplicableError extends DomainUnprocessableError {
  readonly code = 'COMPANY_DRIVER_RATE_NOT_APPLICABLE';

  constructor() {
    super(
      'La tarifa diaria del conductor de la empresa solo se puede digitar en un alquiler con conductor de la empresa ' +
        '(contrato formalizado con esa variante).',
    );
  }
}

/** ENTREGA-02 (Respuestas 2026-10-20 #10): alcolimetro desfavorable/rechazado = check "no cumple rango" + foto obligatoria. */
export class AlcoholTestPhotoRequiredError extends DomainUnprocessableError {
  readonly code = 'ALCOHOL_TEST_PHOTO_REQUIRED';

  constructor() {
    super(
      'Un alcolimetro desfavorable o rechazado exige la foto de la prueba como evidencia (zona ALCOHOL_TEST). Subala antes de registrar el resultado.',
    );
  }
}

/**
 * 16-dic-2026: la base de datos rechazo guardar la evaluacion notarial (por ejemplo una restriccion). Antes llegaba como un
 * 500 sin mensaje; ahora responde con un codigo y un detalle claros (el motivo tecnico queda en el log del servidor).
 */
export class NotaryEvaluationPersistenceError extends DomainError {
  readonly code = 'NOTARY_EVALUATION_PERSISTENCE_ERROR';
  readonly httpStatus = 500;

  constructor(prismaCode: string | null) {
    super(
      'No se pudo guardar la evaluación notarial. Intenta de nuevo; si el problema continúa, avisa a Soporte con este código.',
      { prismaCode, retryable: false },
    );
  }
}

/** T3 (27-nov-2026): video del alcoholímetro obligatorio en paso 2. */
export class AlcoholTestVideoRequiredError extends DomainUnprocessableError {
  readonly code = 'ALCOHOL_TEST_VIDEO_REQUIRED';

  constructor() {
    super(
      'El video de la prueba de alcolímetro es obligatorio (video/mp4 o video/webm en zona ALCOHOL_TEST). Súbalo antes de registrar el resultado.',
    );
  }
}

/** T3 (27-nov-2026): adjunto de consulta al MTC obligatorio en paso 2. */
export class MtcAttachmentRequiredError extends DomainUnprocessableError {
  readonly code = 'MTC_ATTACHMENT_REQUIRED';

  constructor() {
    super(
      'El adjunto de la consulta al MTC (captura o PDF) es obligatorio para completar el paso 2.',
    );
  }
}

/** T2/T3 (1-dic-2026): hoja del biométrico entregada por notaría obligatoria en paso 3 (modalidad NOTARY). */
export class BiometricSheetRequiredError extends DomainUnprocessableError {
  readonly code = 'BIOMETRIC_SHEET_REQUIRED';

  constructor() {
    super(
      'La hoja del biométrico de notaría (zona BIOMETRIC_SHEET, PDF o imagen) es obligatoria para evaluar con notaría.',
    );
  }
}

/** T2/T3 (1-dic-2026): constancia de verificación RENIEC obligatoria en paso 3 (modalidad RENIEC, con o sin excepción). */
export class ReniecRecordRequiredError extends DomainUnprocessableError {
  readonly code = 'RENIEC_RECORD_REQUIRED';

  constructor() {
    super(
      'La constancia de verificación RENIEC (zona RENIEC_RECORD, PDF o imagen) es obligatoria para evaluar sin notaría.',
    );
  }
}

/** DEC-ALQ-DRIVERRATE-002 (Respuestas 2026-10-20 #2): sin tarifa digitada no termina el proceso de alquiler. */
export class CompanyDriverRateRequiredError extends DomainUnprocessableError {
  readonly code = 'COMPANY_DRIVER_RATE_REQUIRED';

  constructor() {
    super(
      'Falta la tarifa diaria del conductor de la empresa. Digitela (set-company-driver-daily-rate) antes de completar la entrega.',
    );
  }
}

/** DEC-ALQ-DRIVERRATE-001/002: la tarifa diaria solo se edita hasta completar la entrega (fin del proceso de alquiler). */
export class CompanyDriverRateClosedError extends DomainConflictError {
  readonly code = 'COMPANY_DRIVER_RATE_CLOSED';

  constructor(status: string) {
    super(`No se puede digitar la tarifa diaria del conductor de la empresa con el alquiler en estado ${status}.`);
  }
}

/** DEC-ALQ-DRIVERRATE-001: monto > 0 con maximo 2 decimales. */
export class CompanyDriverRateInvalidError extends DomainBadRequestError {
  readonly code = 'COMPANY_DRIVER_RATE_INVALID';

  constructor() {
    super('La tarifa diaria debe ser un monto mayor que 0 con un maximo de 2 decimales (hasta 99999999.99).');
  }
}

/** Russbel 22-oct-2026 (decision 1; BR-CON-003, EX-CON-001): Consulta es el unico punto de entrada; `POST /rentals` exige `inquiryId`. */
export class RentalInquiryRequiredError extends DomainUnprocessableError {
  readonly code = 'INQUIRY_REQUIRED';

  constructor() {
    super(
      'Un alquiler nace siempre de una Consulta (BR-CON-003): registra y cotiza la consulta y usa ' +
        'POST /inquiries/{id}/commands/convert-to-rental, o parte de una reserva con POST /rentals/from-reservation/{id}.',
    );
  }
}

/** `POST /rentals`: el vehiculo debe ser el de la cotizacion vigente de la consulta (como en convert-to-rental). */
export class RentalInquiryVehicleMismatchError extends DomainUnprocessableError {
  readonly code = 'INQUIRY_VEHICLE_MISMATCH';

  constructor() {
    super('El vehículo indicado no es el de la cotización vigente de la consulta.');
  }
}

/** El `customerId` enviado no es el cliente de la consulta indicada. */
export class RentalInquiryCustomerMismatchError extends DomainUnprocessableError {
  readonly code = 'INQUIRY_CUSTOMER_MISMATCH';

  constructor() {
    super('El cliente indicado no coincide con el cliente de la consulta.');
  }
}

/** Russbel 22-oct-2026 (decision 3): Reserva -> Alquiler solo desde el dia pactado (hora de Lima). Antes del dia: 422. */
export class ReservationStartNotReachedError extends DomainUnprocessableError {
  readonly code = 'RESERVATION_START_NOT_REACHED';

  constructor(startDate: string) {
    super(`La reserva es para el ${startDate} (hora de Lima): el alquiler solo puede iniciarse desde ese dia.`, { startDate });
  }
}

/** Russbel 22-oct-2026 (decision 3): pasado el dia pactado aplica el protocolo de no-show por Gerencia; no se inicia alquiler. */
export class ReservationStartDatePassedError extends DomainUnprocessableError {
  readonly code = 'RESERVATION_START_DATE_PASSED';

  constructor(startDate: string) {
    super(
      `La fecha pactada de la reserva (${startDate}, hora de Lima) ya paso: aplica el protocolo de no-show por Gerencia (cancelar por no-show); no se puede iniciar el alquiler.`,
      { startDate },
    );
  }
}

/** Decision 8 (22-oct-2026): garantia insuficiente respecto a la tarifa de Flota (x2 si DOUBLE_DEPOSIT) o monto no valido. */
export class GuaranteeBelowRequiredError extends DomainUnprocessableError {
  readonly code = 'INVALID_DEPOSIT_AMOUNT';

  constructor(submitted: string, required: string, multiplier: number) {
    super(
      `La garantia (${submitted}) es menor que la exigida por la tarifa de Flota (${required}${multiplier === 2 ? ', doble garantia' : ''}).`,
      { submittedAmount: submitted, requiredAmount: required, multiplier },
    );
  }
}

/** Decision 8: el cobro de la garantia exige comprobante (medio, nº de operacion/recibo, pagador, comprobante subido). */
export class GuaranteePaymentProofRequiredError extends DomainUnprocessableError {
  readonly code = 'PAYMENT_PROOF_REQUIRED';

  constructor(missing: string[]) {
    super(`Falta el comprobante del cobro de la garantia: ${missing.join(', ')}.`, { missing });
  }
}

/** Pago de alquiler: el sistema solo guarda el pago y exige el voucher subido (la cuenta destino la decide el negocio). */
export class RentPaymentProofRequiredError extends DomainUnprocessableError {
  readonly code = 'PAYMENT_PROOF_REQUIRED';

  constructor(missing: string[]) {
    super(`Falta el comprobante del pago del alquiler: ${missing.join(', ')}.`, { missing });
  }
}

/** BR-ALQ-011: pagos hechos por un agente externo requieren verificacion adicional. */
export class ExternalAgentVerificationRequiredError extends DomainUnprocessableError {
  readonly code = 'EXTERNAL_AGENT_VERIFICATION_REQUIRED';

  constructor() {
    super(
      'El pago lo realiza un agente externo (BR-ALQ-011): indique el documento del pagador y confirme la verificacion adicional (externalAgentVerified=true).',
    );
  }
}

export class GuaranteeVoucherNotFoundError extends DomainUnprocessableError {
  readonly code = 'PAYMENT_VOUCHER_NOT_FOUND';

  constructor() {
    super('El comprobante indicado no existe entre los documentos de este alquiler (suba primero un documento PAYMENT_VOUCHER).');
  }
}

/** BR-CON-004 / H-X1: documentos o datos requeridos segun nacionalidad no validados. Distingue archivo vs dato de ficha. */
export class RentalDocumentsIncompleteError extends DomainUnprocessableError {
  readonly code = 'DOCUMENTS_INCOMPLETE';

  constructor(
    missing: string[],
    required: string[],
    options?: { missingFiles?: string[]; missingData?: string[] },
  ) {
    const missingFiles = options?.missingFiles;
    const missingData = options?.missingData;
    let message: string;
    if (missingFiles !== undefined || missingData !== undefined) {
      const files = missingFiles ?? [];
      const data = missingData ?? [];
      const parts: string[] = [];
      if (files.length > 0) {
        parts.push(`Faltan documentos requeridos: ${files.join(', ')}.`);
      }
      if (data.length > 0) {
        parts.push('Falta la fecha de ingreso al país en la ficha del cliente.');
      }
      message = parts.join(' ');
    } else {
      message = `Faltan documentos requeridos: ${missing.join(', ')}.`;
    }
    super(message, {
      missingDocuments: missing,
      requiredDocuments: required,
      ...(missingFiles ? { missingFiles } : {}),
      ...(missingData ? { missingData } : {}),
    });
  }
}

/** Decision 2 (22-oct-2026): el credito de reserva nunca supera la garantia (sin saldo a favor); defensa en formalizar contrato. */
export class ReservationCreditExceedsGuaranteeError extends DomainUnprocessableError {
  readonly code = 'RESERVATION_EXCEEDS_GUARANTEE';

  constructor(reservationAmount: string, guarantee: string) {
    super(
      `El monto de la reserva (${reservationAmount}) no puede superar la garantia del alquiler (${guarantee}); no hay saldo a favor.`,
      { reservationAmount, guarantee },
    );
  }
}

/** DEC-ALQ-CANCEL-001: la cancelacion exige un motivo valido. */
export class RentalCancelReasonInvalidError extends DomainBadRequestError {
  readonly code = 'INVALID_CANCEL_REASON';

  constructor(allowed: readonly string[]) {
    super(`Motivo de cancelacion no valido. Use ${allowed.join(', ')} (OTHER exige una nota de al menos 10 caracteres).`);
  }
}

export class NotaryEvaluationRequiredError extends DomainUnprocessableError {
  readonly code = 'NOTARY_EVALUATION_REQUIRED';

  constructor() {
    super('Primero se debe evaluar la notaria (evaluate-notary): no hay evaluacion notarial que aprobar.');
  }
}

/** H-F1 (10-dic-2026): formalizar sin haber evaluado la notaría responde 409 NOTARY_EVALUATION_REQUIRED con mensaje accionable. */
export class FormalizeRequiresNotaryEvaluationError extends DomainConflictError {
  readonly code = 'NOTARY_EVALUATION_REQUIRED';

  constructor() {
    super('Antes de formalizar evalúa la notaría (verificación biométrica favorable).');
  }
}

/** H-F1 (10-dic-2026): subir evidencia de entrega (etapa 4) mientras el alquiler está en etapa 3. */
export class DeliveryEvidenceNotAllowedInStage3Error extends DomainConflictError {
  readonly code = 'RENTAL_STATE_CONFLICT';

  constructor() {
    super('La evidencia de entrega se sube en la etapa 4, después de formalizar el contrato.');
  }
}

export class NotaryExceptionNotApplicableError extends DomainUnprocessableError {
  readonly code = 'NOTARY_EXCEPTION_NOT_APPLICABLE';

  constructor(result: string) {
    super(
      `La evaluacion notarial dio ${result}: solo DOUBLE_DEPOSIT, THIRD_PATH_ELIGIBLE o MANUAL_REVIEW admiten aprobacion de excepcion por Gerencia.`,
    );
  }
}

/** Bloque F3 (15-dic-2026): alquiler sin notaría con garantía doble exige autorización previa de Gerencia + RENIEC favorable. */
export class DoubleDepositApprovalRequiredError extends DomainUnprocessableError {
  readonly code = 'DOUBLE_DEPOSIT_APPROVAL_REQUIRED';

  constructor(
    detail = 'El alquiler sin notaría con doble garantía requiere autorización de Gerencia (Fiorella o José) y verificación biométrica RENIEC favorable antes de formalizar.',
  ) {
    super(detail);
  }
}

/** BR-ALQ-002, HU-28, SC-ALQ-001: el trámite notarial lo asume la empresa y está prohibido clasificarlo como pago del cliente. */
export class NotaryExpenseCannotBeCustomerPaymentError extends DomainUnprocessableError {
  readonly code = 'NOTARY_EXPENSE_CANNOT_BE_CUSTOMER_PAYMENT';

  constructor() {
    super('El trámite notarial lo asume la empresa y está prohibido clasificarlo como pago del cliente (BR-ALQ-002, HU-28, SC-ALQ-001).');
  }
}


/** A-01 (29-oct-2026): evaluar notaria exige la verificacion biometrica favorable marcada por el personal. */
export class BiometricVerificationRequiredError extends DomainUnprocessableError {
  readonly code = 'BIOMETRIC_VERIFICATION_REQUIRED';

  constructor() {
    super('Marca la verificacion biometrica favorable antes de evaluar la notaria.');
  }
}

/** A-02 (29-oct-2026): ENTREGA-02 no continua sin confirmar manualmente RENIEC y MTC. */
export class IdentityVerificationRequiredError extends DomainUnprocessableError {
  readonly code = 'IDENTITY_VERIFICATION_REQUIRED';

  constructor(missing: string[]) {
    super(
      `Confirma manualmente la verificacion de ${missing.join(' y ')} antes de continuar. ` +
        'Solo Gerencia puede exceptuar RENIEC (con motivo); MTC no admite excepcion.',
    );
  }
}

/** BR-INS-002/003: el checklist tiene exactamente 3 videos independientes (interior, exterior, instrucciones); no se admite un cuarto. */
export const MAX_EVIDENCE_VIDEOS = 3;

export const MAX_EVIDENCE_PHOTOS = 35;

export class ChecklistPhotoLimitExceededError extends DomainUnprocessableError {
  readonly code = 'CHECKLIST_PHOTO_LIMIT_EXCEEDED';

  constructor(max: number = MAX_EVIDENCE_PHOTOS, currentCount: number = max) {
    super(
      `El checklist ya tiene ${currentCount} fotos registradas (máximo permitido: ${max}). Las zonas de documentos y controles (ALCOHOL_TEST, MTC, BIOMETRIC_SHEET, RENIEC_RECORD, FUEL_LEVEL, ODOMETER) no cuentan para este tope. Elimina una foto del checklist antes de subir otra.`,
      {
        currentCount,
        max,
        violations: [{ field: 'evidence', rule: 'BR-INS-002/003', currentCount, max }],
      },
    );
  }
}

export class EvidenceVideoLimitReachedError extends DomainUnprocessableError {
  readonly code = 'CHECKLIST_VIDEO_LIMIT_EXCEEDED';

  constructor(max: number = MAX_EVIDENCE_VIDEOS) {
    super(
      `El checklist ya tiene los ${max} videos permitidos (BR-INS-002/003). Elimina uno antes de subir otro.`,
      { violations: [{ field: 'evidence', rule: 'BR-INS-002/003', max }] },
    );
  }
}

export const ChecklistVideoLimitExceededError = EvidenceVideoLimitReachedError;

export class EvidenceVideoTooShortError extends DomainUnprocessableError {
  readonly code = 'EVIDENCE_VIDEO_TOO_SHORT';

  constructor(durationSeconds: number, minSeconds: number) {
    super(formatVideoTooShortMessage(durationSeconds, minSeconds), { durationSeconds, minSeconds });
  }
}

export class InvalidRentAmountError extends DomainUnprocessableError {
  readonly code = 'INVALID_RENT_AMOUNT';

  constructor(provided: string, required: string) {
    super(`El monto de alquiler a pagar (${provided}) no puede ser menor al monto exigido (${required}).`);
  }
}

export class RentPaymentRequiredError extends DomainUnprocessableError {
  readonly code = 'RENT_PAYMENT_REQUIRED';

  constructor() {
    super('El pago del alquiler es obligatorio para formalizar el contrato.');
  }
}

export class RentalAlreadyActiveError extends DomainUnprocessableError {
  readonly code = 'RENTAL_ALREADY_ACTIVE';

  constructor() {
    super('No se puede modificar ni reabrir un alquiler que ya se encuentra activo.');
  }
}

export class ReopenReasonRequiredError extends DomainBadRequestError {
  readonly code = 'REASON_REQUIRED';

  constructor() {
    super('Debe ingresar un motivo de reapertura de al menos 5 caracteres.');
  }
}

