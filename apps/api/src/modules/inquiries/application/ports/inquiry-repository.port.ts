import type { VehicleTransmission } from '../../../fleet/domain/vehicle';
import type { Prisma } from '@prisma/client';
import { InquiryStatus } from '../../domain/inquiry-status';
import { InquiryChannel } from '../../domain/inquiry-channel';
import { InquiryNationality } from '../../domain/inquiry-nationality';
import { InquiryDataOrigin } from '../../domain/inquiry-data-origin';

export interface QuotationRecord {
  id: string;
  vehicleId: string;
  rateCardVersionId: string;
  destination: string;
  estimatedDays: number;
  amount: string;
  currency: string;
  plan?: string | null;
  validUntil: Date;
  createdAt: Date;
}

export interface InteractionRecord {
  id: string;
  channel: InquiryChannel;
  occurredAt: Date;
  outcome: string | null;
  note: string | null;
}

/**
 * Snapshot del viaje capturado en CON-02 (CONFLICT-CON-002 resuelto):
 * la identidad del prospecto (nombre, documento, nacionalidad) se persiste
 * en Customer; Inquiry conserva solo el contexto del viaje.
 * Todos los campos son `null` solo en consultas `LEGACY_STUB`.
 */
export interface InquirySnapshot {
  destination: string | null;
  destinationId?: string | null;
  estimatedDays: number | null;
  travelStartDate: Date | null;
  partySize: number | null;
  isDirtRoad?: boolean | null;
  /** 18-dic-2026: transmision pedida por el cliente; null = indistinto. */
  requestedTransmission?: VehicleTransmission | null;
}

/**
 * Hallazgo MEDIO de revalidacion PR#7 ("listado carga historial completo por
 * fila"): la bandeja (CON-01) usa esta proyeccion de resumen - sin
 * interactions ni quotations. Solo el detalle (CON-04) carga el historial.
 */
export interface InquirySummaryRecord extends InquirySnapshot {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  customerId: string | null;
  channel: InquiryChannel | null;
  touristUse: boolean;
  dataOrigin: InquiryDataOrigin;
  status: InquiryStatus;
  closedReason: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  inquiryDetails?: string | null;
  quickCompletedAt?: Date | null;
  createdAt: Date;
  createdBy: string;
  createdByName?: string | null;
  version: number;
}

export interface InquiryRecord extends InquirySummaryRecord {
  /** Nacionalidad del cliente de la consulta (BR-CON-004); null si no hay cliente o no se capturo. */
  customerNationality: InquiryNationality | null;
  /** Tipo de documento del cliente (O-54: RUC determina documentos de persona jurídica). */
  customerDocumentType?: string | null;
  interactions: InteractionRecord[];
  quotations: QuotationRecord[];
}

export interface CreateInquiryInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  customerId: string;
  channel: InquiryChannel;
  touristUse: boolean;
  destination: string;
  destinationId?: string | null;
  estimatedDays: number;
  travelStartDate?: Date;
  partySize?: number;
  isDirtRoad?: boolean;
  requestedTransmission?: VehicleTransmission | null;
  createdBy: string;
  createdByName?: string | null;
}

export interface CreateQuickInquiryInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  channel: InquiryChannel;
  contactName?: string | null;
  contactPhone: string;
  inquiryDetails: string;
  inquiryDate?: Date;
  createdBy: string;
  createdByName?: string | null;
}

export interface CompleteQuickInquiryInput extends InquiryScope {
  id: string;
  expectedVersion: number;
  customerId: string;
  destination: string;
  destinationId?: string | null;
  estimatedDays: number;
  touristUse?: boolean;
  travelStartDate?: Date | null;
  partySize?: number | null;
  isDirtRoad?: boolean;
  requestedTransmission?: VehicleTransmission | null;
  quickCompletedAt: Date;
}

export interface UpdateInquiryInput extends InquiryScope {
  id: string;
  expectedVersion?: number;
  channel?: InquiryChannel;
  customerId?: string;
  touristUse?: boolean;
  destination?: string;
  destinationId?: string | null;
  estimatedDays?: number;
  travelStartDate?: Date | null;
  partySize?: number | null;
  isDirtRoad?: boolean;
  requestedTransmission?: VehicleTransmission | null;
  contactName?: string | null;
  contactPhone?: string | null;
  inquiryDetails?: string | null;
}

/**
 * Toda lectura o mutacion puntual se identifica por el scope completo
 * (organizationId + operatingCompanyId + branchId), nunca solo por
 * organizationId - mismo criterio que `ReservationScope` desde PR#6.
 */
export interface InquiryScope {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
}

export interface ListInquiriesFilter extends InquiryScope {
  customerId?: string;
  channel?: InquiryChannel;
  status?: InquiryStatus;
  createdBy?: string;
  createdFrom?: Date;
  createdTo?: Date;
  /**
   * Hallazgo MEDIO de revalidacion PR#7 ("el cursor temporal se ignora"):
   * keyset real sobre (createdAt DESC, id DESC) - la pagina siguiente
   * trae las filas estrictamente anteriores a este par.
   */
  cursor?: { createdAt: Date; id: string };
  limit: number;
}

/**
 * Fila append-only de `interactions` (hallazgo CON P-06) que el repositorio
 * escribe en la MISMA transaccion que la mutacion. Si `channel` es null
 * (consulta LEGACY_STUB sin canal) no se escribe.
 */
export interface InteractionInput {
  channel: InquiryChannel | null;
  outcome: string;
  note?: string;
}

export interface QuoteInquiryInput extends InquiryScope {
  interaction?: InteractionInput;
  id: string;
  expectedVersion: number;
  vehicleId: string;
  destination: string;
  estimatedDays: number;
  amount: string;
  currency: string;
  plan?: string | null;
  rateCardVersionId: string;
  validUntil: Date;
}

export interface StaleInquiryRecord extends InquiryScope {
  id: string;
  version: number;
  channel: InquiryChannel | null;
  customerId: string | null;
  createdAt: Date;
}

export interface CloseInquiryInput extends InquiryScope {
  interaction?: InteractionInput;
  id: string;
  expectedVersion: number;
  reason: string;
  note?: string;
}

export interface ConvertToReservationInput extends InquiryScope {
  interaction?: InteractionInput;
  id: string;
  expectedVersion: number;
}

export type ConvertToRentalInput = ConvertToReservationInput;

export interface CustomerRecord {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  fullName: string;
  nationality: InquiryNationality | null;
  countryEntryDate: Date | null;
  /** Semaforo del cliente (NORMAL/AMBAR/ROJO). ROJO no se atiende en ningun proceso (Decisiones 29-oct #3). */
  status?: string;
}

export interface CreateCustomerInput {
  organizationId: string;
  operatingCompanyId: string;
  fullName: string;
  documentType: string;
  documentNumber: string;
  nationality: InquiryNationality;
  countryEntryDate?: Date;
  createdBy?: string | null;
  createdByName?: string | null;
}

/**
 * TDD-CON-001.md secciones 9-12 - puerto de persistencia de Consulta.
 *
 * - `quote` crea el snapshot `Quotation` y transiciona a COTIZADA en una
 *   sola transaccion, condicionada por version y estado de origen.
 * - `close`/`convertToReservation` reciben `tx` para que el llamador
 *   incluya auditoria (y, en la conversion, la creacion de la Reserva) en
 *   la misma transaccion.
 */
export abstract class InquiryRepositoryPort {
  abstract create(input: CreateInquiryInput): Promise<InquiryRecord>;
  abstract createQuick(input: CreateQuickInquiryInput): Promise<InquiryRecord>;
  abstract completeQuick(input: CompleteQuickInquiryInput): Promise<InquiryRecord>;
  abstract update(input: UpdateInquiryInput): Promise<InquiryRecord>;
  abstract findById(id: string, scope: InquiryScope, tx?: Prisma.TransactionClient): Promise<InquiryRecord | null>;
  abstract list(filter: ListInquiriesFilter): Promise<InquirySummaryRecord[]>;

  abstract findCustomerById(id: string): Promise<CustomerRecord | null>;
  abstract findCustomerByPhone(phone: string, operatingCompanyId: string): Promise<CustomerRecord | null>;
  abstract findCustomerByDocument(
    documentType: string,
    documentNumber: string,
    operatingCompanyId: string,
  ): Promise<CustomerRecord | null>;
  abstract createCustomer(input: CreateCustomerInput): Promise<CustomerRecord>;

  abstract quote(input: QuoteInquiryInput, fromStatuses: InquiryStatus[]): Promise<InquiryRecord>;

  /**
   * Reunión 21-dic-2026: consultas abiertas (REGISTRADA/COTIZADA) registradas antes de `cutoff` que NO tienen reserva ni
   * alquiler asociados; candidatas al cierre automático. Recorre todas las organizaciones (la usa solo el job del sistema).
   */
  abstract findStaleOpenInquiries(cutoff: Date, limit: number): Promise<StaleInquiryRecord[]>;

  abstract close(
    input: CloseInquiryInput,
    fromStatuses: InquiryStatus[],
    tx?: Prisma.TransactionClient,
  ): Promise<InquiryRecord>;

  abstract convertToReservation(
    input: ConvertToReservationInput,
    fromStatuses: InquiryStatus[],
    tx: Prisma.TransactionClient,
  ): Promise<InquiryRecord>;

  /** Mismo contrato que `convertToReservation` (COTIZADA -> CONVERTIDA), para Alquiler directo. */
  abstract convertToRental(
    input: ConvertToRentalInput,
    fromStatuses: InquiryStatus[],
    tx: Prisma.TransactionClient,
  ): Promise<InquiryRecord>;
}
