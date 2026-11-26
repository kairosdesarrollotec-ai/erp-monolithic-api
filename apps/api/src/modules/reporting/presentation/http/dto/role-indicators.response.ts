export interface RoleIndicatorsCustomerService {
  /** Total de consultas atendidas en el período. */
  inquiriesAttended: number;
  /** Total de consultas que llegaron a reserva o alquiler (contacto efectivo). */
  convertedInquiries: number;
  /** Consultas abiertas (REGISTRADA o COTIZADA) sin ninguna interacción de seguimiento. */
  unfollowedOpenInquiries: number;
  /** Tasa de conversión (0 a 1). */
  conversionRate: number;
}

export interface PendingPaymentItem {
  /** Cantidad de pagos pendientes de este tipo. */
  count: number;
  /** Antigüedad promedio en días. */
  averageAgeDays: number;
  /** Antigüedad del elemento más antiguo en días. */
  oldestAgeDays: number;
}

export interface PendingPaymentsSummary {
  /** Reservas sin pago validado. */
  unvalidatedReservations: PendingPaymentItem;
  /** Garantías sin liquidar. */
  unsettledDeposits: PendingPaymentItem;
  /** Reembolsos por venta pendientes. */
  pendingSaleRefunds: PendingPaymentItem;
}

export interface RoleIndicatorsAdministrative {
  /** Alquileres formalizados en el período (en ámbito individual solo cuenta formalized_by del usuario). */
  formalizedRentals: number;
  /** Expedientes completos al cierre (alquileres CLOSED con completitud 100% de rental-file-rules). */
  closedFilesCompleteness100: number;
  /** Total de alquileres CLOSED en el período. */
  totalClosedRentals: number;
  /** Tasa de expedientes completos al 100% al cierre (0 a 1). */
  closedFilesCompletenessRate: number;
  /** Devoluciones cerradas dentro de 24 h de la garantía. */
  returnsClosedWithin24h: number;
  /** Total de devoluciones evaluadas con fecha de referencia válida. */
  returnsEvaluated: number;
  /** Devoluciones sin fecha de referencia válida (excluidas del total evaluado y reportadas aparte). */
  returnsWithoutReferenceDate: number;
  /** Tasa de devoluciones cerradas en 24h sobre las evaluadas. */
  returnsClosedWithin24hRate: number;
  /** Pagos pendientes con antigüedad a nivel de equipo (no atribuibles a una persona). */
  pendingPayments: PendingPaymentsSummary;
}

export interface RoleIndicatorsOperational {
  /** Incidencias abiertas (ABIERTA y VIA_LEGAL). */
  openIncidents: number;
  /** Tiempo promedio de resolución de incidencias resueltas en el período (en horas). */
  averageIncidentResolutionHours: number | null;
  /** Tiempo promedio de cierre/subsanación de observaciones de Formato 05 (RIO) en el período (en horas). */
  averageObservationClosureHours: number | null;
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
