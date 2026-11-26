/**
 * Respuesta del endpoint GET /reporting/operational.
 * Contrato: packages/contracts/openapi/reporting.yaml — OperationalKpisResponse.
 */
export interface DailyRentalEntry {
  date: string;
  count: number;
}

export interface OperationalKpis {
  activeRentals: number;
  activeReservations: number;
  pendingReturns: number;
  availableVehicles: number;
  blockedVehicles: number;
  /** Total de vehículos de la empresa en cualquier estado (aditivo). */
  totalVehicles: number;
  /** Vehículos en estado RENTED (aditivo). */
  rentedVehicles: number;
  openIncidents: number;
  fleetOccupancyRate: number;
  dailyRentals: DailyRentalEntry[];
}

export interface OperationalKpisResult {
  companyId: string;
  branchId: string;
  dateFrom: string;
  dateTo: string;
  kpis: OperationalKpis;
  generatedAt: string;
}
