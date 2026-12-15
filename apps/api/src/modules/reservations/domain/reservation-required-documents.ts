import {
  customerDocumentSlotsFor,
  missingCustomerDocumentSlots,
  type CustomerDocumentSlotCode,
} from '../../../common/domain/customer-document-catalog';

/**
 * A1 / H1 (15-dic-2026): catálogo unificado de documentos del cliente para Consulta, Reserva y Alquiler Paso 1.
 * - Peruano: 5 archivos (DNI anverso, DNI reverso, licencia anverso, licencia reverso, recibo de servicio).
 * - Extranjero: pasaporte, licencia anverso, licencia reverso, constancia de hospedaje (+ CE opcional).
 * - Persona jurídica (RUC): ficha RUC, DNI conductor anverso/reverso, licencia anverso/reverso y adenda.
 * Compatibilidad hacia atrás: reservas existentes con un único `ID_DOCUMENT`, `LICENSE`/`DRIVER_LICENSE` o
 * `PROOF_OF_ADDRESS` siguen siendo válidas sin migración destructiva.
 */
export type ReservationCustomerDocumentType = CustomerDocumentSlotCode;

export interface RequiredReservationDocument {
  type: ReservationCustomerDocumentType;
  label: string;
}

export function requiredReservationDocuments(
  nationality: string | null | undefined,
  customerDocumentType?: string | null,
): RequiredReservationDocument[] {
  return customerDocumentSlotsFor(nationality, customerDocumentType)
    .filter((slot) => slot.required)
    .map((slot) => ({ type: slot.code, label: slot.label }));
}

export function missingReservationDocuments(
  nationality: string | null | undefined,
  uploadedTypes: Iterable<string>,
  customerDocumentType?: string | null,
): RequiredReservationDocument[] {
  return missingCustomerDocumentSlots(nationality, uploadedTypes, customerDocumentType).map((slot) => ({
    type: slot.code,
    label: slot.label,
  }));
}
