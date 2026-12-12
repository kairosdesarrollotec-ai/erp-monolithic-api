import type { EvidenceDeletionStatus, EvidenceDeletionTargetKind } from '../../../domain/evidence-deletion-types';

export interface EvidenceDeletionEvidenceResponse {
  type: string;
  zone: string;
  uploadedBy: string;
  uploadedByEmail?: string | null;
  uploadedByName?: string | null;
  uploadedAt: string;
}

export interface EvidenceDeletionRequestResponse {
  id: string;
  companyId: string;
  branchId: string;
  targetKind: EvidenceDeletionTargetKind;
  targetId: string;
  evidenceId: string;
  evidence: EvidenceDeletionEvidenceResponse;
  reason: string;
  /** Estado efectivo: una solicitud abierta cuya vigencia paso se informa EXPIRED. */
  status: EvidenceDeletionStatus;
  requestedBy: string;
  requestedByEmail?: string | null;
  requestedByName?: string | null;
  requestedAt: string;
  firstApprovedBy: string | null;
  firstApprovedByEmail?: string | null;
  firstApprovedByName?: string | null;
  firstApprovedAt: string | null;
  firstApprovalNote: string | null;
  secondApprovedBy: string | null;
  secondApprovedByEmail?: string | null;
  secondApprovedByName?: string | null;
  secondApprovedAt: string | null;
  secondApprovalNote: string | null;
  rejectedBy: string | null;
  rejectedByEmail?: string | null;
  rejectedByName?: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  executedAt: string | null;
  expiredAt: string | null;
  expiresAt: string;
  version: number;
  /** Lo que puede hacer el usuario que consulta (para pintar los botones); la autoridad sigue siendo el backend. */
  viewer: { canApprove: boolean; canReject: boolean };
}
