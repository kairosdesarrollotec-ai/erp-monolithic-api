import type { EvidenceDeletionRequestView } from '../../application/queries/evidence-deletion-view';
import {
  resolveActorFields,
  type ResolvedActor,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import type { EvidenceDeletionRequestResponse } from './dto/evidence-deletion.response';

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

export function toEvidenceDeletionResponse(
  view: EvidenceDeletionRequestView,
  actorsMap?: ReadonlyMap<string, ResolvedActor>,
): EvidenceDeletionRequestResponse {
  const r = view.request;
  const requester = resolveActorFields({ uid: r.requestedBy, actorsMap });
  const uploader = resolveActorFields({ uid: r.evidenceSnapshot.uploadedBy, actorsMap });
  const firstApprover = resolveActorFields({ uid: r.firstApprovedBy, actorsMap });
  const secondApprover = resolveActorFields({ uid: r.secondApprovedBy, actorsMap });
  const rejector = resolveActorFields({ uid: r.rejectedBy, actorsMap });
  return {
    id: r.id,
    companyId: r.operatingCompanyId,
    branchId: r.branchId,
    targetKind: r.targetKind,
    targetId: r.parentId,
    evidenceId: r.evidenceId,
    // El objectUrl del archivo NO se expone aqui: la foto fija completa vive en la base y en la auditoria.
    evidence: {
      type: r.evidenceSnapshot.type,
      zone: r.evidenceSnapshot.zone,
      uploadedBy: r.evidenceSnapshot.uploadedBy,
      uploadedByEmail: uploader.correo,
      uploadedByName: uploader.nombre,
      uploadedAt: r.evidenceSnapshot.uploadedAt,
    },
    reason: r.reason,
    status: r.status,
    requestedBy: r.requestedBy,
    requestedByEmail: requester.correo,
    requestedByName: requester.nombre,
    requestedAt: r.requestedAt.toISOString(),
    firstApprovedBy: r.firstApprovedBy,
    firstApprovedByEmail: firstApprover.correo,
    firstApprovedByName: firstApprover.nombre,
    firstApprovedAt: iso(r.firstApprovedAt),
    firstApprovalNote: r.firstApprovalNote,
    secondApprovedBy: r.secondApprovedBy,
    secondApprovedByEmail: secondApprover.correo,
    secondApprovedByName: secondApprover.nombre,
    secondApprovedAt: iso(r.secondApprovedAt),
    secondApprovalNote: r.secondApprovalNote,
    rejectedBy: r.rejectedBy,
    rejectedByEmail: rejector.correo,
    rejectedByName: rejector.nombre,
    rejectedAt: iso(r.rejectedAt),
    rejectionReason: r.rejectionReason,
    executedAt: iso(r.executedAt),
    expiredAt: iso(r.expiredAt),
    expiresAt: r.expiresAt.toISOString(),
    version: r.version,
    viewer: view.viewer,
  };
}
