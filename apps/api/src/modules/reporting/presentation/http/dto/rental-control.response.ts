export interface RentalControlItem {
  rentalId: string;
  code: string;
  vehicleId: string;
  vehiclePlate: string;
  vehicleModel: string;
  customerId: string;
  customerName: string;
  customerDocumentNumber: string;
  customerContact: string;
  daysCount: number;
  startAt: string;
  endAt: string;
  rentalAmount: number;
  depositAmount: number;
  depositedAmount: number | null;
  totalCost: number;
  paymentMethod: string;
  voucherUrls: string[];
  planName: string;
  receiptsValidated: boolean | null;
  evidenceComplete: boolean | null;
  damagesResolved: boolean | null;
  observations: string | null;
}

export interface RentalControlResponse {
  companyId: string;
  branchId: string | null;
  month: string;
  generatedAt: string;
  totalCount: number;
  items: RentalControlItem[];
}
