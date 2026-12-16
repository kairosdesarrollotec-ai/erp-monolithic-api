import { VehicleDataWarning } from '../../../../../common/domain/vehicle-data-warnings';
import { ReservationStatus } from '../../../domain/reservation-status';
import { ChannelMode, CustomerLocation } from '../../../domain/channel-mode';
import type { ReservationHoldChannel } from '../../../domain/reservation-hold';

export type ReservationHoldReleasedReason = 'PAYMENT_REGISTERED' | 'EXPIRED' | 'CONFIRMED';

export interface SaleResolutionResponse {
  id: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  reason: string;
  offeredVehicle: { id: string; plate: string; label: string } | null;
  offerNote: string | null;
  flaggedAt: string;
  alternativeVehicleId: string | null;
  refundStatus: 'PENDING_TRANSFER' | 'TRANSFERRED' | null;
  transferVoucher?: string | null;
  transferredAt?: string | null;
  transferredBy?: string | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
}

export interface ReservationPaymentResponse {
  amount: string;
  method: 'TRANSFERENCIA' | 'DEPOSITO' | 'PLIN' | 'YAPE' | 'EFECTIVO' | 'POS';
  operationNumber: string | null;
  payerName: string;
  voucherDocumentId: string | null;
  registeredBy: string | null;
  /** Pago dividido: segunda parte en otro medio de pago (amount es el TOTAL; primera parte = amount - split.amount). */
  split: {
    amount: string;
    method: 'TRANSFERENCIA' | 'DEPOSITO' | 'PLIN' | 'YAPE' | 'EFECTIVO' | 'POS';
    operationNumber: string | null;
    voucherDocumentId: string | null;
  } | null;
}

export interface ReservationReminderResponse {
  id: string;
  reservationId: string;
  status: 'PENDING' | 'SENT' | 'FAILED';
  dueAt: string;
  messageText: string;
  generatedAt: string;
  sentAt: string | null;
  sentBy: string | null;
  resultNote: string | null;
  attempts: number;
}

export interface AirportServiceResponse {
  id: string;
  targetType: 'RESERVATION' | 'RENTAL';
  targetId: string;
  scheduledAt: string;
  location: string;
  additionalAmount: string;
  notes: string | null;
  registeredBy: string;
  createdAt: string;
}

/** TDD-RES-001.md seccion 11 - forma de respuesta HTTP de una reserva. */
export interface ReservationResponse {
  id: string;
  status: ReservationStatus;
  channelMode: ChannelMode;
  /** BR-RES-005: si el cliente puede acercarse a la oficina (null en reservas creadas sin este dato). */
  canComeToOffice: boolean | null;
  /** DAT-RES-001: ubicacion declarada del cliente al momento de la reserva (null en reservas creadas sin este dato). */
  customerLocation: CustomerLocation | null;
  version: number;
  customer: { id: string; name: string; nationality?: string | null; documentType?: string | null };
  vehicle: { id: string; plate: string; label: string };
  /** DEC-ALQ-VEHDATA-001: un aviso por cada dato del vehiculo que falta (capacidad, garantia, combustible). No bloquea. */
  vehicleWarnings: VehicleDataWarning[];
  startAt: string;
  endAt: string;
  requiredPayment: { amount: string; currency: string };
  requirements: {
    paymentValidatedAt: string | null;
    documentsCompletedAt: string | null;
    isRemote?: boolean;
    video360Uploaded?: boolean;
    signedAcceptanceUploaded?: boolean;
    reservationContractUploaded?: boolean;
    reservationPoliciesSigned?: boolean;
    videoSentConfirmationUploaded?: boolean;
    /** R5 (Hallazgo 28): lista exacta de documentos faltantes para poder confirmar la reserva según modalidad. */
    missingDocuments?: string[];
  };
  missingRequirements: string[];
  /** A2 (H10): lista legible en español de cada requisito faltante para confirmar la reserva. */
  missingRequirementLabels?: string[];
  /** Decision 8: comprobante del pago registrado (null si aun no se registro). */
  payment: ReservationPaymentResponse | null;
  confirmedAt: string | null;
  createdAt: string;
  createdBy?: string;
  createdByEmail?: string | null;
  createdByName?: string | null;
  registradoPor?: { id: string; correo?: string | null; nombre: string } | null;
  registradoEn?: string | null;
  /** T5 (Ola 2): fecha/hora ISO UTC en que vence el bloqueo temporal del borrador (null si no hay bloqueo vigente). */
  holdExpiresAt: string | null;
  /** T5 (Ola 2): canal del bloqueo temporal vigente (PRESENCIAL | REMOTO; null si no hay bloqueo vigente). */
  holdChannel: ReservationHoldChannel | null;
  /** R5: motivo por el cual el bloqueo temporal ya no está vigente (PAYMENT_REGISTERED | EXPIRED | CONFIRMED; null si sigue activo o fue cancelada). */
  holdReleasedReason?: ReservationHoldReleasedReason | null;
  /** 2026-12-04: fecha/hora ISO UTC en que venció el bloqueo temporal (null si sigue vigente o no venció). */
  holdExpiredAt?: string | null;
  /** R5: tope máximo absoluto (ISO UTC) hasta el cual se puede ampliar el bloqueo vigente (null si no hay bloqueo vigente). */
  holdMaxExpiresAt?: string | null;
  /** R5: cantidad de ampliaciones usadas en el bloqueo vigente (null si no hay bloqueo vigente). */
  holdExtensionsUsed?: number | null;
  /** R5: duración máxima acumulada permitida en minutos para el canal del bloqueo vigente (60 presencial / 120 remoto; null si no hay bloqueo). */
  holdMaxMinutes?: number | null;
  /** RES-08: true si ya llego la fecha pactada (now >= startAt). El no-show NO es automatico (pendiente de Fiorella). */
  startDatePassed: boolean;
  /** RES-07: ultima resolucion por venta del vehiculo. Solo el detalle (GET /reservations/{id}) la incluye. */
  saleResolution?: SaleResolutionResponse | null;
  /** C3: Estado del recordatorio 3 h antes del recojo (null si aún no se ha registrado). */
  reminder?: ReservationReminderResponse | null;
  /** C1: Solicitud de servicio de aeropuerto si existe para esta reserva. */
  airportService?: AirportServiceResponse | null;
}
