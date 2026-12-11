import { ReturnFuelLevel } from '../../domain/return-status';

export class ReceiveProvisionalCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly rentalId: string,
    /** @deprecated 2026-12-04 (O-31): opcional; la lectura oficial proviene del RNC (Formato 06). */
    public readonly mileageAtReturn?: number | null,
    /** @deprecated 2026-12-04 (O-31): opcional; la lectura oficial proviene del RNC (Formato 06). */
    public readonly fuelLevelAtReturn?: ReturnFuelLevel | null,
    public readonly customerPresent?: boolean,
    public readonly notes?: string,
    public readonly identityVerified?: boolean,
    public readonly identityDocumentType?: string,
    public readonly identityDocumentNumber?: string,
    public readonly identityMatchesHolder?: boolean,
    public readonly identityResult?: 'CONFORME' | 'NO_CONFORME',
    public readonly observation?: string,
  ) {}
}
