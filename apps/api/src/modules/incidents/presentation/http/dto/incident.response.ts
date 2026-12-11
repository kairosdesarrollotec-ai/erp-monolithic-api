import type { IncidentActionKind, IncidentSeverity, IncidentStatus, IncidentType } from '../../../domain/incident-catalog';

export interface IncidentActionEntryResponse {
  id: string;
  kind: IncidentActionKind;
  description: string;
  authorUserId: string;
  authorEmail?: string | null;
  authorName?: string | null;
  createdAt: string;
}

/** Contrato incidents.yaml: IncidentResponse (fila de la bandeja INC-01). */
export interface IncidentResponse {
  id: string;
  companyId: string;
  branchId: string;
  rentalId: string;
  /** Codigo legible del expediente: hoy el Alquiler no tiene codigo propio, por eso siempre null. */
  rentalCode: string | null;
  returnId: string | null;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  description: string;
  suggestion: string | null;
  reportedAt: string;
  responsibleUserId: string;
  responsibleUserEmail?: string | null;
  responsibleUserName?: string | null;
  resolutionSummary: string | null;
  resolvedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** H-N21 (10-dic-2026): solo incluido cuando el actor tiene AUDIT.VIEW_ACTORS (Gerencia / Admin). */
  registradoPor?: { id: string; correo?: string | null; nombre: string } | null;
  registradoEn?: string | null;
}

/** Contrato incidents.yaml: IncidentDetailResponse (INC-02) = IncidentResponse + timeline append-only ascendente. */
export interface IncidentDetailResponse extends IncidentResponse {
  actions: IncidentActionEntryResponse[];
}
