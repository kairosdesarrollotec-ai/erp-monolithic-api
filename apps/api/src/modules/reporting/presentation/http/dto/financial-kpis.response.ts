/**
 * Respuesta del endpoint GET /reporting/financial.
 * Contrato: packages/contracts/openapi/reporting.yaml — FinancialKpisResponse.
 */
export interface FinancialRevenueBreakdown {
  /** Tarifa del plan × días facturables. */
  planTariffAmount: number;
  /** Cargo por retraso en devolución. */
  lateFeeAmount: number;
  /** Multa por combustible en devolución. */
  fuelPenaltyAmount: number;
  /** Cargo por paralización en taller. */
  immobilizationAmount: number;
  /** Cargo adicional por servicio de aeropuerto. */
  airportServiceAmount: number;
  /** Total facturable/devengado del alquiler (suma de las 5 líneas). */
  totalBillableRevenue: number;
  /** Alquileres CLOSED sin fecha de cierre real (returns.closed_at ni rental_deposits.closed_at). */
  closedRentalsWithoutCloseDateCount: number;
}

export interface FinancialVehicleBreakdownItem {
  vehicleId: string;
  vehiclePlate: string;
  vehicleModel: string;
  planTariffAmount: number;
  lateFeeAmount: number;
  fuelPenaltyAmount: number;
  immobilizationAmount: number;
  airportServiceAmount: number;
  /** Subtotal ingreso facturable/devengado del vehículo (suma de las 5 líneas). */
  rentalRevenue: number;
  /** Garantías retenidas del vehículo en el período (aparte del ingreso del alquiler). */
  retainedDeposits: number;
  /** Gastos del vehículo (expenses + company_expenses notariales). Presente solo con EXPENSE.READ. */
  expensesAmount?: number;
  /** Ingreso facturable/devengado menos gastos del vehículo (referencial). Presente solo con EXPENSE.READ. */
  netResultReferential?: number;
}

export interface FinancialKpis {
  rentalRevenue: number;
  revenueBreakdown: FinancialRevenueBreakdown;
  depositsHeld: number;
  depositsReturned: number;
  depositsRetained: number;
  depositsPartiallyRetained: number;
  netDepositsRetained: number;
}

export interface FinancialExpenseCategorySummary {
  categoryId: string;
  categoryName: string;
  group: 'SERVICIOS_BASICOS' | 'MANTENIMIENTO_VEHICULO' | 'OTROS';
  amount: number;
  count: number;
}

export interface FinancialExpenseVehicleSummary {
  vehicleId: string;
  vehiclePlate: string;
  vehicleModel?: string;
  amount: number;
  count: number;
}

export interface FinancialExpensesBlock {
  totalExpenses: number;
  byCategory: FinancialExpenseCategorySummary[];
  byVehicle: FinancialExpenseVehicleSummary[];
  netIncomeReferential: number;
}

export interface FinancialKpisResult {
  companyId: string;
  branchId?: string | null;
  dateFrom: string;
  dateTo: string;
  kpis: FinancialKpis;
  /** Cruce de ingresos desglosados y (con EXPENSE.READ) gastos por vehículo en el período (Fase 2 Ítem C). */
  byVehicle: FinancialVehicleBreakdownItem[];
  /** Presente solo si el actor posee EXPENSE.READ además de REPORT.READ_FINANCIAL (Fase 2 Ítem A). */
  expenses?: FinancialExpensesBlock;
  generatedAt: string;
}
