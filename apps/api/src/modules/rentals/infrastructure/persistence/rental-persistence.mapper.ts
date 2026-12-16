import type { PaymentSplitRecord } from '../../../reservations/domain/reservation-payment-method';
import { Prisma } from '@prisma/client';
import {
  RentalRecord,
  RentalPartyRecord,
  NotaryEvaluationRecord,
  RentalContractRecord,
  RentalDepositRecord,
  RentalExtensionRecord,
  RentalPaymentRecord,
  RentalChargeLineRecord,
} from '../../application/ports/rental-repository.port';
import type { RentalChargeBreakdownLine } from '../../domain/rental-charge-breakdown';
import { RentalStatus } from '../../domain/rental-status';
import { ExtensionStatus } from '../../domain/extension-status';
import { RentalPartyRole } from '../../domain/rental-party-role';
import { IdentityMode, NotaryResult, ReniecResult } from '../../domain/notary-result';

export type RentalWithRelations = Prisma.RentalGetPayload<{
  include: {
    customer: true;
    vehicle: true;
    parties: true;
    notaryEvaluation: true;
    contract: true;
    deposit: true;
  };
}>;

export function toRentalPartyRecord(p: {
  id: string;
  rentalId: string;
  customerId: string;
  role: string;
  addendumDocumentRef?: string | null;
  createdAt: Date;
}): RentalPartyRecord {
  return {
    id: p.id,
    rentalId: p.rentalId,
    customerId: p.customerId,
    role: p.role as RentalPartyRole,
    addendumDocumentRef: p.addendumDocumentRef ?? null,
    createdAt: p.createdAt,
  };
}

export function toNotaryEvaluationRecord(row: {
  id: string;
  rentalId: string;
  policyVersion: number;
  result: string;
  reason: string;
  evaluatedAt: Date;
  approvedBy: string | null;
  justification: string | null;
  biometricVerified?: boolean;
  biometricVerifiedBy?: string | null;
  previousRentalsCount?: number | null;
  reniecVerified?: boolean | null;
  reniecVerifiedBy?: string | null;
  reniecVerifiedAt?: Date | null;
  reniecExceptionReason?: string | null;
  reniecExceptionApprovedBy?: string | null;
  identityMode?: string | null;
  reniecVerifierName?: string | null;
  reniecResult?: string | null;
  backgroundCheckReviewed?: boolean | null;
  requestedAttendanceAt?: Date | null;
  scheduleReasonCode?: string | null;
  notaryScheduleSnapshot?: string | null;
  nextAvailableSlotAt?: Date | null;
} | null): NotaryEvaluationRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    rentalId: row.rentalId,
    policyVersion: row.policyVersion,
    result: row.result as NotaryResult,
    reason: row.reason,
    evaluatedAt: row.evaluatedAt,
    approvedBy: row.approvedBy,
    justification: row.justification,
    biometricVerified: row.biometricVerified ?? false,
    biometricVerifiedBy: row.biometricVerifiedBy ?? null,
    previousRentalsCount: row.previousRentalsCount ?? null,
    reniecVerified: row.reniecVerified ?? null,
    reniecVerifiedBy: row.reniecVerifiedBy ?? null,
    reniecVerifiedAt: row.reniecVerifiedAt ?? null,
    reniecExceptionReason: row.reniecExceptionReason ?? null,
    reniecExceptionApprovedBy: row.reniecExceptionApprovedBy ?? null,
    identityMode: (row.identityMode as IdentityMode | null) ?? null,
    reniecVerifierName: row.reniecVerifierName ?? null,
    reniecResult: (row.reniecResult as ReniecResult | null) ?? null,
    backgroundCheckReviewed: row.backgroundCheckReviewed ?? null,
    requestedAttendanceAt: row.requestedAttendanceAt ?? null,
    scheduleReasonCode: row.scheduleReasonCode ?? null,
    notaryScheduleSnapshot: row.notaryScheduleSnapshot ?? null,
    nextAvailableSlotAt: row.nextAvailableSlotAt ?? null,
  };
}

export function toRentalContractRecord(row: {
  id: string;
  rentalId: string;
  templateId: string | null;
  documentRef: string;
  status: string;
  signedAt: Date | null;
  contractVariant?: string | null;
  depositRequired?: boolean;
  reservationCreditExcess?: Prisma.Decimal | string;
  fingerprintTaken?: boolean;
  fingerprintMarkedBy?: string | null;
  fingerprintMarkedAt?: Date | null;
  correlativeNumber?: string | null;
  sequenceNumber?: number | null;
  printedAt?: Date | null;
  printCount?: number;
  printedBy?: string | null;
  isVoided?: boolean;
  voidReason?: string | null;
  voidedBy?: string | null;
  voidedAt?: Date | null;
  createdAt: Date;
} | null): RentalContractRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    rentalId: row.rentalId,
    templateId: row.templateId,
    documentRef: row.documentRef,
    status: row.status,
    signedAt: row.signedAt,
    contractVariant: row.contractVariant ?? null,
    depositRequired: row.depositRequired ?? true,
    reservationCreditExcess: row.reservationCreditExcess != null ? Number(row.reservationCreditExcess.toString()).toFixed(2) : '0.00',
    fingerprintTaken: row.fingerprintTaken ?? false,
    fingerprintMarkedBy: row.fingerprintMarkedBy ?? null,
    fingerprintMarkedAt: row.fingerprintMarkedAt ?? null,
    correlativeNumber: row.correlativeNumber ?? null,
    sequenceNumber: row.sequenceNumber ?? null,
    printedAt: row.printedAt ?? null,
    printCount: row.printCount ?? 0,
    printedBy: row.printedBy ?? null,
    isVoided: row.isVoided ?? false,
    voidReason: row.voidReason ?? null,
    voidedBy: row.voidedBy ?? null,
    voidedAt: row.voidedAt ?? null,
    createdAt: row.createdAt,
  };
}

export function toRentalDepositRecord(row: {
  id: string;
  rentalId: string;
  originalAmount: Prisma.Decimal | string;
  currency: string;
  status: string;
  reservationCreditAmount?: Prisma.Decimal | string;
  reservationCreditExcess?: Prisma.Decimal | string;
  paymentAmount?: Prisma.Decimal | string | null;
  paymentMethod?: string | null;
  paymentOperationNumber?: string | null;
  payerName?: string | null;
  payerDocumentNumber?: string | null;
  payerIsExternalAgent?: boolean;
  externalAgentVerifiedBy?: string | null;
  paymentVoucherDocumentId?: string | null;
  paymentRegisteredBy?: string | null;
  destinationBankAccountId?: string | null;
  destinationBankName?: string | null;
  destinationAccountNumber?: string | null;
  paymentSplit?: unknown;
  createdAt: Date;
} | null): RentalDepositRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    rentalId: row.rentalId,
    originalAmount: row.originalAmount.toString(),
    currency: row.currency,
    status: row.status,
    reservationCreditAmount: Number((row.reservationCreditAmount ?? 0).toString()).toFixed(2),
    reservationCreditExcess: Number((row.reservationCreditExcess ?? 0).toString()).toFixed(2),
    payment:
      row.paymentMethod && row.paymentAmount != null
        ? {
            amount: Number(row.paymentAmount.toString()).toFixed(2),
            method: row.paymentMethod,
            operationNumber: row.paymentOperationNumber ?? null,
            payerName: row.payerName ?? '',
            payerDocumentNumber: row.payerDocumentNumber ?? null,
            payerIsExternalAgent: row.payerIsExternalAgent ?? false,
            externalAgentVerifiedBy: row.externalAgentVerifiedBy ?? null,
            voucherDocumentId: row.paymentVoucherDocumentId ?? null,
            registeredBy: row.paymentRegisteredBy ?? null,
            destinationBankAccountId: row.destinationBankAccountId ?? null,
            destinationBankName: row.destinationBankName ?? null,
            destinationAccountNumber: row.destinationAccountNumber ?? null,
            split: (row.paymentSplit as PaymentSplitRecord | null | undefined) ?? null,
          }
        : null,
    createdAt: row.createdAt,
  };
}

export function toRentalPaymentRecord(row: {
  id: string;
  rentalId: string;
  amount: Prisma.Decimal | number;
  currency: string;
  method: string;
  operationNumber: string | null;
  payerName: string | null;
  payerDocumentNumber: string | null;
  destinationBankAccountId: string | null;
  destinationBankName: string | null;
  destinationAccountNumber: string | null;
  voucherDocumentId: string | null;
  breakdownLines?: unknown;
  paymentSplit?: unknown;
  status: string;
  registeredBy: string;
  registeredAt: Date;
}): RentalPaymentRecord {
  return {
    id: row.id,
    rentalId: row.rentalId,
    amount: row.amount.toString(),
    currency: row.currency,
    method: row.method,
    operationNumber: row.operationNumber ?? null,
    payerName: row.payerName ?? null,
    payerDocumentNumber: row.payerDocumentNumber ?? null,
    destinationBankAccountId: row.destinationBankAccountId ?? null,
    destinationBankName: row.destinationBankName ?? null,
    destinationAccountNumber: row.destinationAccountNumber ?? null,
    voucherDocumentId: row.voucherDocumentId ?? null,
    breakdownLines: Array.isArray(row.breakdownLines)
      ? (row.breakdownLines as RentalChargeBreakdownLine[])
      : null,
    split: (row.paymentSplit as PaymentSplitRecord | null | undefined) ?? null,
    status: row.status,
    registeredBy: row.registeredBy,
    registeredAt: row.registeredAt,
  };
}

export function toRentalChargeLineRecord(row: {
  id: string;
  rentalId: string;
  concept: string;
  dailyRate: Prisma.Decimal | number | string;
  days: number;
  subtotal: Prisma.Decimal | number | string;
  currency: string;
  registeredBy: string;
  registeredAt: Date;
  updatedBy: string | null;
  updatedAt: Date;
  notes: string | null;
}): RentalChargeLineRecord {
  return {
    id: row.id,
    rentalId: row.rentalId,
    concept: row.concept,
    dailyRate: Number(row.dailyRate.toString()).toFixed(2),
    days: row.days,
    subtotal: Number(row.subtotal.toString()).toFixed(2),
    currency: row.currency,
    registeredBy: row.registeredBy,
    registeredAt: row.registeredAt,
    updatedBy: row.updatedBy ?? null,
    updatedAt: row.updatedAt,
    notes: row.notes ?? null,
  };
}

export function toRentalRecord(row: RentalWithRelations): RentalRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    operatingCompanyId: row.operatingCompanyId,
    branchId: row.branchId,
    inquiryId: row.inquiryId,
    reservationId: row.reservationId,
    customerId: row.customerId,
    customerName: row.customer.fullName,
    customerDocNumber: row.customer.documentNumber,
    vehicleId: row.vehicleId,
    vehiclePlate: row.vehicle.plate,
    vehicleBrand: row.vehicle.brand,
    vehicleModel: row.vehicle.model,
    vehicleDepositMinimum: row.vehicle.depositMinimum != null ? Number(row.vehicle.depositMinimum) : null,
    vehicleThirdPathEligible: row.vehicle.thirdPathEligible,
    customerNationality: row.customer.nationality ?? null,
    customerDocumentType: row.customer.documentType,
    customerCountryEntryDate: row.customer.countryEntryDate ?? null,
    vehiclePassengerCapacity: row.vehicle.passengerCapacity ?? null,
    vehicleFuelPrice: row.vehicle.fuelPrice != null ? Number(row.vehicle.fuelPrice) : null,
    vehicleFuelMaxLines: (row.vehicle as { fuelMaxLines?: number | null }).fuelMaxLines ?? null,
    planCode: row.planCode,
    status: row.status as RentalStatus,
    startAt: row.startAt,
    expectedEndAt: row.expectedEndAt,
    alcoholTestResult: row.alcoholTestResult,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    createdByName: row.createdByName ?? null,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    version: row.version,
    companyDriverDailyRate: row.companyDriverDailyRate != null ? Number(row.companyDriverDailyRate.toString()).toFixed(2) : null,
    cancellation:
      row.cancelReason && row.cancelledAt && row.cancelledBy
        ? { reason: row.cancelReason, note: row.cancelNote, cancelledAt: row.cancelledAt, cancelledBy: row.cancelledBy }
        : null,
    parties: row.parties.map(toRentalPartyRecord),
    notaryEvaluation: toNotaryEvaluationRecord(row.notaryEvaluation),
    contract: toRentalContractRecord(row.contract),
    deposit: toRentalDepositRecord(row.deposit),
    payments: ((row as any).payments ?? []).map(toRentalPaymentRecord),
    chargeLines: ((row as any).chargeLines ?? []).map(toRentalChargeLineRecord),
    validationRequiresRecheck: (row as any).validationRequiresRecheck ?? false,
    notaryRequiresRecheck: (row as any).notaryRequiresRecheck ?? false,
    contractRequiresRecheck: (row as any).contractRequiresRecheck ?? false,
  };
}

export function toRentalExtensionRecord(row: {
  id: string;
  rentalId: string;
  requestedEndAt: Date;
  status: string;
  paymentId: string | null;
  addendumDocumentRef: string | null;
  reason?: string | null;
  requestedAt: Date;
  resolvedAt: Date | null;
}): RentalExtensionRecord {
  return {
    id: row.id,
    rentalId: row.rentalId,
    requestedEndAt: row.requestedEndAt,
    status: row.status as ExtensionStatus,
    paymentId: row.paymentId,
    addendumDocumentRef: row.addendumDocumentRef,
    reason: row.reason ?? null,
    requestedAt: row.requestedAt,
    resolvedAt: row.resolvedAt,
  };
}
