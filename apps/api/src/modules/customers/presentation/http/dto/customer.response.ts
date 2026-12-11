export interface CustomerResponse {
  id: string;
  organizationId: string;
  operatingCompanyId: string;
  fullName: string;
  documentType: string;
  documentNumber: string;
  nationality?: 'PERUANO' | 'EXTRANJERO' | null;
  countryEntryDate?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  riskStatus?: 'NORMAL' | 'AMBAR' | 'ROJO';
  riskReason?: string | null;
  createdAt: string;
  updatedAt: string;
  /** H-N21 (10-dic-2026): solo incluido cuando el actor tiene AUDIT.VIEW_ACTORS (Gerencia / Admin). */
  registradoPor?: { id: string; correo?: string | null; nombre: string } | null;
  registradoEn?: string | null;
}

export interface ListCustomersResponse {
  items: CustomerResponse[];
  total: number;
}
