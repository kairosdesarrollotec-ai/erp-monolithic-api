import { ReturnEvidenceType } from '../../domain/return-status';
import type { EvidenceCaptureInput } from '../../../../common/domain/evidence-capture';

export class RecordReturnEvidenceCommand {
  constructor(
    public readonly returnId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly type: ReturnEvidenceType,
    public readonly zone: string,
    public readonly objectUrl: string,
    public readonly durationSeconds?: number,
    public readonly capture?: EvidenceCaptureInput,
  ) {}
}
