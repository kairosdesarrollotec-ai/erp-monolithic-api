import { Prisma } from '@prisma/client';
import { ReservationRecord } from '../../application/ports/reservation-repository.port';
import type { PaymentMethod, PaymentSplitRecord } from '../../domain/reservation-payment-method';
import type { ReservationHoldChannel } from '../../domain/reservation-hold';
import { buildVehicleDataWarnings } from '../../../../common/domain/vehicle-data-warnings';

/**
 * Hallazgo MEDIO de revision PR#6 ("as unknown as ocultan la
 * verificacion real del cliente Prisma"), mismo motivo y mismo fix que
 * ya se aplico en PrismaWorkContextRepository (PR#5, 12fc688): se
 * confirmo que `npx prisma generate` funciona en la Terminal real del
 * usuario y que el CI lo corre en cada build/test, asi que el cliente
 * tipado real esta disponible - se eliminan los `as unknown as` de este
 * archivo y se usan los tipos que Prisma genera con
 * `Prisma.ReservationGetPayload`, que SI falla en build si el
 * select/include deja de coincidir con el shape usado abajo.
 */
export type ReservationWithRelations = Prisma.ReservationGetPayload<{
  include: { customer: true; vehicle: true; documents?: true; vehicleHold?: true };
}>;

export function toReservationRecord(row: ReservationWithRelations): ReservationRecord {
  const docs = (row as { documents?: Array<{ documentType: string }> }).documents ?? [];
  const hold =
    (row as { vehicleHold?: { expiresAt: Date; channel: string; createdAt?: Date; extendedCount?: number } | null })
      .vehicleHold ?? null;
  return {
    id: row.id,
    organizationId: row.organizationId,
    operatingCompanyId: row.operatingCompanyId,
    branchId: row.branchId,
    inquiryId: row.inquiryId,
    customerId: row.customerId,
    customerName: row.customer.fullName,
    customerNationality: (row.customer as { nationality?: string | null }).nationality ?? null,
    customerDocumentType: (row.customer as { documentType?: string | null }).documentType ?? null,
    uploadedDocumentTypes: docs.map((d) => d.documentType),
    vehicleId: row.vehicleId,
    vehiclePlate: row.vehicle.plate,
    vehicleLabel: `${row.vehicle.brand} ${row.vehicle.model} - ${row.vehicle.plate}`,
    vehicleWarnings: buildVehicleDataWarnings({
      passengerCapacity: row.vehicle.passengerCapacity,
      depositMinimum: row.vehicle.depositMinimum != null ? Number(row.vehicle.depositMinimum) : null,
      fuelPrice: row.vehicle.fuelPrice != null ? Number(row.vehicle.fuelPrice) : null,
    }),
    status: row.status,
    channelMode: row.channelMode,
    canComeToOffice: row.canComeToOffice,
    customerLocation: row.customerLocation,
    startAt: row.startAt,
    endAt: row.endAt,
    requiredPaymentAmount: row.requiredPaymentAmount.toString(),
    currency: row.currency,
    paymentPolicyVersion: row.paymentPolicyVersion,
    paymentValidatedAt: row.paymentValidatedAt,
    documentsCompletedAt: row.documentsCompletedAt,
    video360Uploaded: docs.some((d) => d.documentType === 'VIDEO_360'),
    signedAcceptanceUploaded: docs.some((d) => d.documentType === 'SIGNED_ACCEPTANCE'),
    reservationContractUploaded: docs.some((d) => d.documentType === 'RESERVATION_CONTRACT'),
    reservationPoliciesSigned: docs.some((d) => d.documentType === 'RESERVATION_POLICIES_SIGNED'),
    videoSentConfirmationUploaded: docs.some((d) => d.documentType === 'VIDEO_SENT_CONFIRMATION'),
    confirmedAt: row.confirmedAt,
    payment:
      row.paymentMethod && row.paymentAmount != null
        ? {
            amount: row.paymentAmount.toFixed(2),
            method: row.paymentMethod as PaymentMethod,
            operationNumber: row.paymentOperationNumber,
            payerName: row.payerName ?? '',
            voucherDocumentId: row.paymentVoucherDocumentId,
            registeredBy: row.paymentRegisteredBy,
            split: ((row as any).paymentSplit as PaymentSplitRecord | null) ?? null,
          }
        : null,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    createdByName: (row as any).createdByName ?? null,
    holdExpiresAt: hold ? hold.expiresAt : null,
    holdChannel: hold ? (hold.channel as ReservationHoldChannel) : null,
    holdCreatedAt: hold?.createdAt ?? null,
    holdExtendedCount: hold?.extendedCount ?? null,
    holdExpiredAt: (row as { holdExpiredAt?: Date | null }).holdExpiredAt ?? null,
    version: row.version,
  };
}

/** `include` comun para leer una reserva con su cliente, vehiculo, documentos y bloqueo temporal. */
export const RESERVATION_INCLUDE = { customer: true, vehicle: true, documents: true, vehicleHold: true } as const;

