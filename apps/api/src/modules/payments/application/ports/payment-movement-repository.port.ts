import type { DepositScope } from './deposit-repository.port';
import type { RentalChargeBreakdownLine } from '../../../rentals/domain/rental-charge-breakdown';

/** Origen del dinero recibido: reserva, garantía, alquiler o cobro de cargo pendiente de devolución. */
export type PaymentMovementSource = 'RESERVATION' | 'GUARANTEE' | 'RENT' | 'PENDING_CHARGE';

/**
 * Pago recibido tal como lo registro el personal: el sistema solo guarda los datos y el voucher; la cuenta a la que
 * entro el dinero la decide el negocio (por eso no hay cuenta destino).
 */
export interface PaymentMovement {
  /** Id del registro de origen (reserva, garantia o pago de alquiler). */
  id: string;
  source: PaymentMovementSource;
  amount: number;
  currency: string;
  method: string | null;
  operationNumber: string | null;
  payerName: string | null;
  payerDocumentNumber: string | null;
  /** URL del voucher subido (null si el registro es anterior a que se exigiera). */
  voucherUrl: string | null;
  registeredAt: Date;
  registeredBy: string | null;
  reservationId: string | null;
  rentalId: string | null;
  clientName: string;
  vehiclePlate: string | null;
  /** H-P1b (10-dic-2026): líneas detalladas que componen el pago del alquiler (ALQUILER, SERVICIO_CONDUCTOR, RESERVA_APLICADA). */
  lines?: RentalChargeBreakdownLine[] | null;
  breakdownSummary?: string | null;
}

export interface ListPaymentMovementsFilters {
  source?: PaymentMovementSource;
  limit: number;
  offset: number;
}

export abstract class PaymentMovementRepositoryPort {
  abstract list(
    scope: DepositScope,
    filters: ListPaymentMovementsFilters,
  ): Promise<{ data: PaymentMovement[]; total: number }>;
}
