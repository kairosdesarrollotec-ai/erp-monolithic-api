import { InquiryRecord, InquirySummaryRecord } from '../../application/ports/inquiry-repository.port';
import { requiredDocumentsFor } from '../../domain/inquiry-nationality';
import { InquiryResponse, InquirySummaryResponse } from './dto/inquiry.response';

function toDateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function toInquirySummaryResponse(
  record: InquirySummaryRecord,
  options?: { canViewActors?: boolean },
): InquirySummaryResponse {
  const canView = options?.canViewActors ?? true;
  return {
    id: record.id,
    companyId: record.operatingCompanyId,
    branchId: record.branchId,
    status: record.status,
    channel: record.channel,
    touristUse: record.touristUse,
    customerId: record.customerId,
    destination: record.destination,
    estimatedDays: record.estimatedDays,
    travelStartDate: toDateOnly(record.travelStartDate),
    partySize: record.partySize,
    isDirtRoad: record.isDirtRoad ?? false,
    dataOrigin: record.dataOrigin,
    closedReason: record.closedReason,
    contactName: record.contactName ?? null,
    contactPhone: record.contactPhone ?? null,
    inquiryDetails: record.inquiryDetails ?? null,
    quickCompletedAt: record.quickCompletedAt ? record.quickCompletedAt.toISOString() : null,
    version: record.version,
    createdAt: record.createdAt.toISOString(),
    createdBy: record.createdBy,
    createdByName: canView ? (record.createdByName ?? null) : null,
  };
}

/** El repositorio entrega `quotations` DESC (0 = mas reciente); se ordena igual por createdAt para no depender de ello. */
function latestQuotation(record: InquiryRecord) {
  return [...record.quotations].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
}

export function toInquiryResponse(
  record: InquiryRecord,
  options?: { canViewActors?: boolean },
): InquiryResponse {
  return {
    ...toInquirySummaryResponse(record, options),
    requiredDocuments: requiredDocumentsFor(record.customerNationality, record.customerDocumentType),
    latestQuotationId: latestQuotation(record)?.id ?? null,
    interactions: record.interactions.map((interaction) => ({
      id: interaction.id,
      channel: interaction.channel,
      occurredAt: interaction.occurredAt.toISOString(),
      outcome: interaction.outcome,
      note: interaction.note,
    })),
    quotations: record.quotations.map((quotation) => ({
      id: quotation.id,
      vehicleId: quotation.vehicleId,
      rateCardVersionId: quotation.rateCardVersionId,
      destination: quotation.destination,
      estimatedDays: quotation.estimatedDays,
      amount: quotation.amount,
      currency: quotation.currency,
      plan: quotation.plan ?? null,
      validUntil: quotation.validUntil.toISOString(),
      createdAt: quotation.createdAt.toISOString(),
    })),
  };
}
