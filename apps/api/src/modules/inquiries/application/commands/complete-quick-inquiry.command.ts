import type { VehicleTransmission } from '../../../fleet/domain/vehicle';
import { InquiryNationality } from '../../domain/inquiry-nationality';

export interface CompleteQuickInquiryProspectInput {
  fullName: string;
  documentType: string;
  documentNumber: string;
  nationality: InquiryNationality;
  countryEntryDate?: Date;
}

export interface CompleteQuickInquirySnapshotInput {
  destination: string;
  destinationId?: string;
  estimatedDays: number;
  touristUse?: boolean;
  travelStartDate?: Date;
  partySize?: number;
  isDirtRoad?: boolean;
  requestedTransmission?: VehicleTransmission | null;
}

export class CompleteQuickInquiryCommand {
  constructor(
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly inquiryId: string,
    public readonly expectedVersion: number,
    public readonly snapshot: CompleteQuickInquirySnapshotInput,
    public readonly customerId?: string,
    public readonly prospect?: CompleteQuickInquiryProspectInput,
  ) {}
}
