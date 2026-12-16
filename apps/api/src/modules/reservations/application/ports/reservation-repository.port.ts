import type { Prisma } from '@prisma/client';
import { VehicleDataWarning } from '../../../../common/domain/vehicle-data-warnings';
import type { VehicleConflict } from '../../../../common/persistence/vehicle-overlap';
import { ReservationStatus } from '../../domain/reservation-status';
import { ChannelMode, CustomerLocation } from '../../domain/channel-mode';
import { PaymentMethod, PaymentSplitRecord } from '../../domain/reservation-payment-method';
import type { ReservationHoldChannel } from '../../domain/reservation-hold';

export interface ReservationRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  inquiryId: string | null;
  customerId: string;
  customerName: string;
  customerNationality?: string | null;
  customerDocumentType?: string | null;
  /** Tipos de documentos ya registrados en `reservation_documents` (A1/A2). */
  uploadedDocumentTypes?: string[];
  vehicleId: string;
  vehiclePlate: string;
  vehicleLabel: string;
  /** DEC-ALQ-VEHDATA-001: avisos por datos faltantes del vehiculo (capacidad, garantia, combustible). */
  vehicleWarnings?: VehicleDataWarning[];
  status: ReservationStatus;
  channelMode: ChannelMode;
  canComeToOffice?: boolean | null;
  customerLocation?: CustomerLocation | null;
  startAt: Date;
  endAt: Date;
  requiredPaymentAmount: string;
  currency: string;
  paymentPolicyVersion: number;
  paymentValidatedAt: Date | null;
  documentsCompletedAt: Date | null;
  /** Requisitos remotos (BR-RES-005, BR-RES-006, SC-RES-003). */
  video360Uploaded?: boolean;
  signedAcceptanceUploaded?: boolean;
  /** 16-dic-2026: contrato de reserva firmado y politicas de reserva firmadas (todas las reservas, presenciales y remotas). */
  reservationContractUploaded?: boolean;
  reservationPoliciesSigned?: boolean;
  /** 16-dic-2026 (remota): captura de confirmacion de que el cliente vio el video del vehiculo (reemplaza el video 360 subido en la reserva). */
  videoSentConfirmationUploaded?: boolean;
  confirmedAt: Date | null;
  /** Decision 8 (22-oct-2026): comprobante del pago registrado (null mientras no se registre). */
  payment?: ReservationPaymentRecord | null;
  createdAt: Date;
  createdBy: string;
  createdByName?: string | null;
  /** T5 (Ola 2): vencimiento del bloqueo temporal en DRAFT (null si no tiene o ya fue liberado). */
  holdExpiresAt?: Date | null;
  /** T5 (Ola 2): canal que determino el plazo del bloqueo temporal (PRESENCIAL | REMOTO). */
  holdChannel?: ReservationHoldChannel | null;
  /** R5: fecha de creación y cantidad de ampliaciones usadas del bloqueo temporal vigente. */
  holdCreatedAt?: Date | null;
  holdExtendedCount?: number | null;
  /** 2026-12-04: fecha/hora en que venció el bloqueo temporal del borrador (null si no venció). */
  holdExpiredAt?: Date | null;
  version: number;
}

export interface ReservationPaymentRecord {
  amount: string;
  method: PaymentMethod;
  /** Nº de operacion, o nº de recibo si el metodo es EFECTIVO. */
  operationNumber: string | null;
  payerName: string;
  voucherDocumentId: string | null;
  registeredBy: string | null;
  /** Pago dividido: segunda parte en otro medio (amount = TOTAL; la primera parte es amount - split.amount). */
  split?: PaymentSplitRecord | null;
}

export interface RegisterReservationPaymentInput {
  amount: string;
  method: PaymentMethod;
  operationNumber?: string;
  payerName: string;
  voucherDocumentId?: string;
  registeredBy: string;
  split?: PaymentSplitRecord | null;
}

export interface CreateReservationInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  inquiryId?: string;
  customerId: string;
  vehicleId: string;
  channelMode: ChannelMode;
  canComeToOffice?: boolean | null;
  customerLocation?: CustomerLocation | null;
  startAt: Date;
  endAt: Date;
  requiredPaymentAmount: string;
  currency: string;
  paymentPolicyVersion: number;
  createdBy: string;
  createdByName?: string | null;
  /** Instante de referencia para calcular el vencimiento del bloqueo temporal (default: new Date()). */
  now?: Date;
}

export interface ExtendReservationHoldInput extends ReservationScope {
  id: string;
  additionalMinutes?: number;
  now?: Date;
}

export interface ExtendReservationHoldResult {
  reservation: ReservationRecord;
  previousExpiresAt: Date;
  newExpiresAt: Date;
  appliedMinutes: number;
  extendedCount: number;
  holdChannel: ReservationHoldChannel;
}

export interface ReservationCustomerRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  /** Semaforo de riesgo del cliente (NORMAL | AMBAR | ROJO). ROJO bloquea (CUSTOMER_BLOCKED). */
  status?: string;
  /** PERUANO | EXTRANJERO; define el set de documentos obligatorios (F6). */
  nationality?: string | null;
  /** DNI | RUC | PASAPORTE | CE...; RUC = persona jurídica (N15: set de documentos propio). */
  documentType?: string | null;
}

export interface ReservationVehicleRecord {
  id: string;
  operatingCompanyId: string;
  /** Garantia del vehiculo (Flota, `deposit_minimum`); null/ausente = no definida. */
  depositMinimum?: number | null;
}

/**
 * Hallazgo critico de revision PR#6 ("IDOR entre sedes/empresas"): toda
 * lectura o mutacion puntual de una reserva se identifica ahora por este
 * scope completo (organizationId + operatingCompanyId + branchId), nunca
 * solo por organizationId. Una asignacion valida del usuario a una
 * empresa/sede de la organizacion ya NO alcanza para leer/mutar una
 * reserva de otra empresa/sede de esa misma organizacion - el scope
 * exacto validado por WorkContextAuthorizationService.authorize() debe
 * coincidir exactamente con el de la fila, o se trata como inexistente
 * (404), no como prohibido (evita confirmar a un atacante que el id
 * existe en otra sede).
 */
export interface ReservationScope {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
}

export interface ListReservationsFilter extends ReservationScope {
  status?: ReservationStatus;
  cursor?: { createdAt: Date; id: string };
  limit: number;
  createdBy?: string;
}

export interface CancelReservationInput extends ReservationScope {
  id: string;
  expectedVersion: number;
  reason: string;
  note?: string;
}

/**
 * TDD-RES-001.md secciones 9-12 - puerto de persistencia de Reserva.
 *
 * Hallazgo critico "cambio de estado y auditoria no son atomicos": las
 * mutaciones aceptan un `tx` opcional (mismo patron que
 * TransactionManagerPort/WorkContextRepositoryPort desde PR#4). El
 * handler abre la transaccion (via TransactionManagerPort.run, con
 * Serializable cuando corresponde - TDD-RES-001.md seccion 10.1) y se la
 * pasa a estos metodos, para que la escritura de auditoria del handler
 * participe de la misma transaccion que la mutacion - un fallo de
 * auditoria revierte tambien la mutacion. El repositorio ya no abre su
 * propia transaccion anidada.
 *
 * CONFLICT-CON-001 (resuelto): se reintroducen findCustomerById y
 * findVehicleById para que CreateReservationHandler pueda validar scope
 * en la creacion directa.
 */
export abstract class ReservationRepositoryPort {
  abstract findCustomerById(id: string): Promise<ReservationCustomerRecord | null>;
  abstract findVehicleById(id: string): Promise<ReservationVehicleRecord | null>;
  abstract isVehicleAvailable(vehicleId: string, startAt: Date, endAt: Date, excludeReservationId?: string): Promise<boolean>;

  abstract create(
    input: CreateReservationInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord>;

  abstract findById(
    id: string,
    scope: ReservationScope,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord | null>;

  abstract list(filter: ListReservationsFilter): Promise<ReservationRecord[]>;


  /** 16-dic-2026 (validacion de voucher fase 1): true si otra reserva de la empresa ya uso ese medio + numero de operacion. */
  abstract isOperationNumberUsed(
    operatingCompanyId: string,
    method: string,
    operationNumber: string,
    excludeReservationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean>;

  abstract registerPayment(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    payment: RegisterReservationPaymentInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord>;

  abstract registerDocuments(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord>;

  /** Seccion 10.1 del TDD: transaccion atomica unica (Serializable, ver TransactionManagerPort). */
  abstract confirm(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    tx: Prisma.TransactionClient,
  ): Promise<ReservationRecord>;

  abstract cancel(
    input: CancelReservationInput,
    tx: Prisma.TransactionClient,
  ): Promise<ReservationRecord>;

  abstract incrementVersion(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord>;

  /** O-39: si la reserva proviene de una consulta, cancela también la consulta de origen pasando a CANCELADA. */
  abstract cancelOriginInquiry(
    inquiryId: string,
    reason: string,
    scope: ReservationScope,
    tx: Prisma.TransactionClient,
  ): Promise<boolean>;

  /** T5: consulta el primer conflicto de disponibilidad (compromiso, reserva o bloqueo temporal vigente). */
  abstract findVehicleConflict?(
    vehicleId: string,
    startAt: Date,
    endAt: Date,
    excludeReservationId?: string,
    now?: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<VehicleConflict | null>;

  /** T5: amplia el bloqueo temporal de una reserva en DRAFT dentro del tope configurado. */
  abstract extendHold?(
    input: ExtendReservationHoldInput,
    tx: Prisma.TransactionClient,
  ): Promise<ExtendReservationHoldResult>;

  /** T5: depura bloqueos temporales ya vencidos (expires_at <= now) y registra RESERVATION_HOLD_EXPIRED. */
  abstract purgeExpiredHolds?(now?: Date): Promise<number>;

  /** 2026-12-04: finaliza de forma idempotente un bloqueo vencido al consultar detalle/timeline. */
  abstract expireHoldIfDue?(id: string, scope: ReservationScope, now?: Date): Promise<Date | null>;
}
