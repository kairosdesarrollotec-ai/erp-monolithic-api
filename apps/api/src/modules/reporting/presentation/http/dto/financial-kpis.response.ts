/**
 * Respuesta del endpoint GET /reporting/financial.
 * Contrato: packages/contracts/openapi/reporting.yaml — FinancialKpisResponse.
 */
export interface FinancialKpis {
  rentalRevenue: number;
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
  expenses: FinancialExpensesBlock;
  generatedAt: string;
}
