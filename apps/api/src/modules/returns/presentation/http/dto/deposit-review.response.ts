import type { ManualCheckKey, ManualCheckStatus, ManualDeductionType } from '../../../domain/deposit-review';

/** returns.yaml v1.16.0 - DepositManualDeductionItem. */
export interface DepositManualDeductionItemResponse {
  id: string;
  returnId: string;
  type: ManualDeductionType;
  amount: number;
  reason: string;
  registeredAt: string;
  registeredBy: string;
}

export interface DepositManualCheckResponse {
  checkKey: ManualCheckKey;
  label: string;
  status: ManualCheckStatus;
  amount: number | null;
  reason: string | null;
}

export interface DepositAutomaticChecksResponse {
  receptionComplete: boolean;
  receiptsValidated: boolean;
  evidenceComplete: boolean;
  noOpenIncidents: boolean;
  damagesResolved: boolean;
  allPassed: boolean;
  details: {
    receptionNotes: string | null;
    receiptsNotes: string | null;
    evidenceNotes: string | null;
    incidentsNotes: string | null;
    damagesNotes: string | null;
  };
}

/** returns.yaml v1.16.0 - DepositReviewResponse (BR-DEV-GAR-001..008). */
export interface DepositReviewResponse {
  returnId: string;
  rentalId: string;
  depositRequired: boolean;
  contractDepositAmount: number;
  depositedAmount: number;
  depositShortfall: number;
  automaticChecks: DepositAutomaticChecksResponse;
  manualChecks: DepositManualCheckResponse[];
  manualDeductions: DepositManualDeductionItemResponse[];
  canRelease: boolean;
  reviewed: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewerName: string | null;
  deadlineAt: string | null;
  remainingHours: number | null;
  fuelPenaltyAmount: number | null;
  manualLateChargeAmount: number | null;
  totalDeductionsAmount: number;
  suggestedRefundAmount: number;
  version: number;
}
