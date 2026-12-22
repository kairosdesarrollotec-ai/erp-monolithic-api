import { RentalEvidenceKind } from '../ports/rental-evidence-repository.port';
import type { EvidenceCaptureInput } from '../../../../common/domain/evidence-capture';

export class RecordEvidenceCommand {
  constructor(
    public readonly rentalId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly type: RentalEvidenceKind,
    public readonly zone: string,
    public readonly objectUrl: string,
    public readonly videoTag?: string,
    public readonly durationSeconds?: number,
    public readonly capture?: EvidenceCaptureInput,
  ) {}
}
