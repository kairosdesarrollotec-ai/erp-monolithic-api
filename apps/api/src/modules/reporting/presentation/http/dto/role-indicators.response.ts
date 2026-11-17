export interface RoleIndicatorsCustomerService {
  /** Total de reservas creadas en el período. */
  reservationsCreated: number;
  /** Total de cotizaciones o consultas convertidas a reserva o alquiler. */
  convertedInquiries: number;
  /** Total de consultas atendidas en el período. */
  totalInquiries: number;
  /** Tasa de conversión de consultas a reservas/alquileres (0 a 1). */
  conversionRate: number;
  /** Tiempo promedio de respuesta inicial a consultas en minutos (null si no hubo respuestas). */
  averageResponseTimeMinutes: number | null;
}

export interface RoleIndicatorsAdministrative {
  /** Total de contratos de alquiler formalizados (SIGNED) en el período. */
  contractsFormalized: number;
  /** Reembolsos de garantía aprobados dentro del plazo normativo de 24 horas. */
  refundsApprovedOnTime: number;
  /** Total de reembolsos de garantía procesados en el período. */
  totalRefundsProcessed: number;
  /** Tasa de reembolsos aprobados en plazo (0 a 1). */
  onTimeRefundRate: number;
  /** Total de incidencias resueltas o cerradas en el período. */
  incidentsProcessed: number;
}

export interface RoleIndicatorsOperational {
  /** Entregas de vehículos realizadas a tiempo. */
  onTimeDeliveries: number;
  /** Total de entregas de vehículos realizadas en el período. */
  totalDeliveries: number;
  /** Tasa de entregas a tiempo (0 a 1). */
  onTimeDeliveryRate: number;
  /** Devoluciones recibidas con inspección y checklist completo. */
  returnsWithCompleteChecklist: number;
  /** Total de devoluciones recibidas en el período. */
  totalReturns: number;
  /** Tasa de devoluciones con checklist completo (0 a 1). */
  completeChecklistRate: number;
  /** Total de incidencias reportadas en el período. */
  incidentsReported: number;
}

export interface RoleIndicatorsGroup {
  customerService?: RoleIndicatorsCustomerService;
  administrative?: RoleIndicatorsAdministrative;
  operational?: RoleIndicatorsOperational;
}

export interface RoleIndicatorsResponse {
  companyId: string;
  branchId?: string | null;
  dateFrom: string;
  dateTo: string;
  scope: 'OWN' | 'TEAM';
  targetUserId?: string | null;
  indicators: RoleIndicatorsGroup;
  generatedAt: string;
}
