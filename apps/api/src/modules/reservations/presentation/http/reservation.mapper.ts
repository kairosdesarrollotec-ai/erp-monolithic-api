import { ReservationRecord } from '../../application/ports/reservation-repository.port';
import {
  resolveActorFields,
  type ResolvedActor,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { isRemoteReservation } from '../../domain/channel-mode';
import { getReservationHoldConfig, resolveHoldChannel } from '../../domain/reservation-hold';
import { missingCustomerDocumentSlots } from '../../../../common/domain/customer-document-catalog';
import {
  AirportServiceResponse,
  ReservationHoldReleasedReason,
  ReservationReminderResponse,
  ReservationResponse,
  SaleResolutionResponse,
} from './dto/reservation.response';
import type { ReservationSaleResolutionRecord } from '../../domain/reservation-sale-resolution';
import type { ReservationReminderRecord } from '../../domain/reservation-reminder';
import type { AirportServiceRecord } from '../../domain/airport-service';

export interface ReservationResponseExtras {
  /** Solo el detalle la carga; `undefined` = no se consulto (la clave se omite), `null` = nunca hubo venta. */
  saleResolution?: ReservationSaleResolutionRecord | null;
  reminder?: ReservationReminderRecord | null;
  airportService?: AirportServiceRecord | null;
  now?: Date;
  canViewActors?: boolean;
  actorsMap?: ReadonlyMap<string, ResolvedActor>;
}

export function toReservationReminderResponse(record: ReservationReminderRecord): ReservationReminderResponse {
  return {
    id: record.id,
    reservationId: record.reservationId,
    status: record.status,
    dueAt: record.dueAt.toISOString(),
    messageText: record.messageText,
    generatedAt: record.generatedAt.toISOString(),
    sentAt: record.sentAt ? record.sentAt.toISOString() : null,
    sentBy: record.sentBy ?? null,
    resultNote: record.resultNote ?? null,
    attempts: record.attempts,
  };
}

export function toAirportServiceResponse(record: AirportServiceRecord): AirportServiceResponse {
  return {
    id: record.id,
    targetType: record.targetType,
    targetId: record.targetId,
    scheduledAt: record.scheduledAt.toISOString(),
    location: record.location,
    additionalAmount: record.additionalAmount,
    notes: record.notes ?? null,
    registeredBy: record.registeredBy,
    createdAt: record.createdAt.toISOString(),
  };
}

export function toSaleResolutionResponse(record: ReservationSaleResolutionRecord): SaleResolutionResponse {
  return {
    id: record.id,
    status: record.status,
    reason: record.reason,
    offeredVehicle: record.offeredVehicle,
    offerNote: record.offerNote,
    flaggedAt: record.flaggedAt.toISOString(),
    alternativeVehicleId: record.alternativeVehicleId,
    refundStatus: record.refundStatus,
    transferVoucher: record.transferVoucher ?? null,
    transferredAt: record.transferredAt ? record.transferredAt.toISOString() : null,
    transferredBy: record.transferredBy ?? null,
    resolutionNote: record.resolutionNote,
    resolvedAt: record.resolvedAt ? record.resolvedAt.toISOString() : null,
  };
}

export function toReservationResponse(record: ReservationRecord, extras: ReservationResponseExtras = {}): ReservationResponse {
  const missingRequirements: string[] = [];
  const missingRequirementLabels: string[] = [];
  const missingDocuments: string[] = [];
  if (!record.paymentValidatedAt) {
    missingRequirements.push('PAYMENT_VALIDATION');
    missingRequirementLabels.push(`Pago de reserva (${record.currency} ${record.requiredPaymentAmount})`);
  }
  const uploadedCustomerDocTypes = record.uploadedDocumentTypes;
  const missingCustomerSlots =
    record.documentsCompletedAt != null
      ? []
      : uploadedCustomerDocTypes !== undefined
        ? missingCustomerDocumentSlots(record.customerNationality, uploadedCustomerDocTypes, record.customerDocumentType)
        : null;

  if (!record.documentsCompletedAt) {
    if (missingCustomerSlots === null) {
      missingRequirements.push('DOCUMENTS_COMPLETE');
      missingDocuments.push('CUSTOMER_DOCUMENT');
      missingRequirementLabels.push('Documentos del cliente');
    } else if (missingCustomerSlots.length > 0) {
      missingRequirements.push('DOCUMENTS_COMPLETE');
      for (const slot of missingCustomerSlots) {
        missingDocuments.push(slot.code);
        missingRequirementLabels.push(slot.label);
      }
    }
  }
  // 16-dic-2026 (reunion Fiorella): contrato de reserva y politicas de reserva firmados, para toda reserva.
  // Solo en borrador: las reservas ya confirmadas antes de este cambio no deben mostrar estos requisitos como faltantes.
  const isDraft = record.status === 'DRAFT';
  if (isDraft && !record.reservationContractUploaded) {
    missingRequirements.push('RESERVATION_CONTRACT');
    missingDocuments.push('RESERVATION_CONTRACT');
    missingRequirementLabels.push('Contrato de reserva firmado');
  }
  if (isDraft && !record.reservationPoliciesSigned) {
    missingRequirements.push('RESERVATION_POLICIES_SIGNED');
    missingDocuments.push('RESERVATION_POLICIES_SIGNED');
    missingRequirementLabels.push('Políticas de reserva leídas y firmadas');
  }
  const isRemote = isRemoteReservation(record);
  if (isRemote) {
    // El video 360° vive ahora en la ficha de cada vehiculo (Flota); en la reserva se exige la captura que confirma
    // que el cliente recibio y vio ese video.
    if (isDraft && !record.videoSentConfirmationUploaded) {
      missingRequirements.push('VIDEO_SENT_CONFIRMATION');
      missingDocuments.push('VIDEO_SENT_CONFIRMATION');
      missingRequirementLabels.push('Captura de confirmación de que el cliente vio el video del vehículo');
    }
    if (!record.signedAcceptanceUploaded) {
      missingRequirements.push('SIGNED_ACCEPTANCE');
      missingDocuments.push('SIGNED_ACCEPTANCE');
      missingRequirementLabels.push('Documento de aceptación firmado');
    }
  }

  const now = extras.now ?? new Date();
  const hasActiveHold =
    record.status === 'DRAFT' &&
    record.paymentValidatedAt == null &&
    record.holdExpiresAt != null &&
    record.holdExpiresAt.getTime() > now.getTime();

  const holdReleasedReason: ReservationHoldReleasedReason | null = hasActiveHold
    ? null
    : record.status === 'CONFIRMED' || record.status === 'CONVERTED'
      ? 'CONFIRMED'
      : record.status === 'DRAFT' && record.paymentValidatedAt != null
        ? 'PAYMENT_REGISTERED'
        : record.status === 'DRAFT'
          ? 'EXPIRED'
          : null;

  const holdExpiredAt = hasActiveHold
    ? null
    : record.holdExpiredAt
      ? record.holdExpiredAt.toISOString()
      : record.status === 'DRAFT' &&
          record.paymentValidatedAt == null &&
          record.holdExpiresAt != null &&
          record.holdExpiresAt.getTime() <= now.getTime()
        ? record.holdExpiresAt.toISOString()
        : null;

  const holdConfig = getReservationHoldConfig();
  const effectiveHoldChannel = hasActiveHold
    ? (record.holdChannel ?? resolveHoldChannel(record))
    : null;
  const holdMaxMinutes = effectiveHoldChannel
    ? effectiveHoldChannel === 'PRESENCIAL'
      ? holdConfig.presencialMaxTotalMinutes
      : holdConfig.remotoMinutes
    : null;
  const holdAnchor = record.holdCreatedAt ?? record.createdAt;
  const holdMaxExpiresAt =
    hasActiveHold && holdMaxMinutes != null
      ? new Date(holdAnchor.getTime() + holdMaxMinutes * 60_000).toISOString()
      : null;
  const holdExtensionsUsed = hasActiveHold ? (record.holdExtendedCount ?? 0) : null;

  const resolvedCreator = extras.canViewActors
    ? resolveActorFields({
        uid: record.createdBy,
        actorsMap: extras.actorsMap,
        fallbackName: record.createdByName,
      })
    : { correo: null, nombre: null };

  return {
    id: record.id,
    status: record.status,
    channelMode: record.channelMode,
    canComeToOffice: record.canComeToOffice ?? null,
    customerLocation: record.customerLocation ?? null,
    version: record.version,
    customer: {
      id: record.customerId,
      name: record.customerName,
      ...(record.customerNationality !== undefined ? { nationality: record.customerNationality } : {}),
      ...(record.customerDocumentType !== undefined ? { documentType: record.customerDocumentType } : {}),
    },
    vehicle: { id: record.vehicleId, plate: record.vehiclePlate, label: record.vehicleLabel },
    vehicleWarnings: record.vehicleWarnings ?? [],
    startAt: record.startAt.toISOString(),
    endAt: record.endAt.toISOString(),
    requiredPayment: { amount: record.requiredPaymentAmount, currency: record.currency },
    requirements: {
      paymentValidatedAt: record.paymentValidatedAt ? record.paymentValidatedAt.toISOString() : null,
      documentsCompletedAt: record.documentsCompletedAt ? record.documentsCompletedAt.toISOString() : null,
      isRemote,
      video360Uploaded: Boolean(record.video360Uploaded),
      signedAcceptanceUploaded: Boolean(record.signedAcceptanceUploaded),
      reservationContractUploaded: Boolean(record.reservationContractUploaded),
      reservationPoliciesSigned: Boolean(record.reservationPoliciesSigned),
      videoSentConfirmationUploaded: Boolean(record.videoSentConfirmationUploaded),
      missingDocuments,
    },
    missingRequirements,
    missingRequirementLabels,
    payment: record.payment
      ? {
          amount: record.payment.amount,
          method: record.payment.method,
          operationNumber: record.payment.operationNumber,
          payerName: record.payment.payerName,
          voucherDocumentId: record.payment.voucherDocumentId,
          registeredBy: record.payment.registeredBy,
          split: record.payment.split ?? null,
        }
      : null,
    confirmedAt: record.confirmedAt ? record.confirmedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    createdBy: record.createdBy,
    createdByEmail: extras.canViewActors ? resolvedCreator.correo : null,
    createdByName: extras.canViewActors ? resolvedCreator.nombre : null,
    ...(extras.canViewActors
      ? {
          registradoPor: record.createdBy
            ? {
                id: record.createdBy,
                correo: resolvedCreator.correo,
                nombre: resolvedCreator.nombre ?? 'Usuario no identificado',
              }
            : null,
          registradoEn: record.createdAt.toISOString(),
        }
      : {}),
    holdExpiresAt: hasActiveHold ? record.holdExpiresAt!.toISOString() : null,
    holdChannel: hasActiveHold ? (record.holdChannel ?? null) : null,
    holdReleasedReason,
    holdExpiredAt,
    holdMaxExpiresAt,
    holdExtensionsUsed,
    holdMaxMinutes,
    startDatePassed: now.getTime() >= record.startAt.getTime(),
    ...(extras.saleResolution === undefined
      ? {}
      : { saleResolution: extras.saleResolution ? toSaleResolutionResponse(extras.saleResolution) : null }),
    ...(extras.reminder === undefined
      ? {}
      : { reminder: extras.reminder ? toReservationReminderResponse(extras.reminder) : null }),
    ...(extras.airportService === undefined
      ? {}
      : { airportService: extras.airportService ? toAirportServiceResponse(extras.airportService) : null }),
  };
}
