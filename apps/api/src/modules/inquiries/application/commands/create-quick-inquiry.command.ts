import { InquiryChannel } from '../../domain/inquiry-channel';

export class CreateQuickInquiryCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly channel: InquiryChannel,
    public readonly contactPhone: string,
    public readonly inquiryDetails: string,
    public readonly contactName?: string | null,
    public readonly inquiryDate?: Date,
  ) {}
}
