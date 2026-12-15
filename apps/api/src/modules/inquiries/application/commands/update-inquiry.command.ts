import { InquiryChannel } from '../../domain/inquiry-channel';

export interface UpdateInquirySnapshot {
  destination?: string;
  destinationId?: string | null;
  estimatedDays?: number;
  travelStartDate?: Date | null;
  partySize?: number | null;
  isDirtRoad?: boolean;
  touristUse?: boolean;
}

export class UpdateInquiryCommand {
  constructor(
    public readonly inquiryId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion?: number,
    public readonly snapshot?: UpdateInquirySnapshot,
    public readonly channel?: InquiryChannel,
    public readonly customerId?: string,
    public readonly contactName?: string | null,
    public readonly contactPhone?: string | null,
    public readonly inquiryDetails?: string | null,
  ) {}
}
