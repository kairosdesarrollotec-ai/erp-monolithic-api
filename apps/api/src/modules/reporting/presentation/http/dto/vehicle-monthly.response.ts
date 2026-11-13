export interface VehicleMonthlyRentalItem {
  rentalId: string;
  code: string;
  customerName: string;
  startAt: string;
  endAt: string;
  actualReturnAt: string | null;
  planName: string;
  observations: string | null;
}

export interface VehicleMonthlyItem {
  vehicleId: string;
  plate: string;
  brand: string;
  model: string;
  rentalsCount: number;
  rentals: VehicleMonthlyRentalItem[];
}

export interface VehicleMonthlySummaryResponse {
  companyId: string;
  branchId: string | null;
  month: string;
  generatedAt: string;
  totalVehicles: number;
  vehicles: VehicleMonthlyItem[];
}
