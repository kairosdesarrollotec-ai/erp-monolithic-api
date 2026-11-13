import { ForbiddenException } from '@nestjs/common';
import type { WorkerRole } from '../../../users/domain/worker-role';

export type RentalAction =
  | 'CREATE'
  | 'READ'
  | 'VALIDATE_DOCUMENTS'
  | 'REGISTER_ALCOHOL_TEST'
  | 'EVALUATE_NOTARY'
  | 'APPROVE_NOTARY_EXCEPTION'
  | 'FORMALIZE_CONTRACT'
  | 'COMPLETE_DELIVERY'
  | 'UPLOAD_EVIDENCE'
  | 'REQUEST_EXTENSION'
  | 'AUTHORIZE_EXTENSION'
  | 'REJECT_EXTENSION'
  | 'MANAGE_CONTRACT_TEMPLATES'
  | 'REPORT_EXTENSION_BREACH'
  | 'CANCEL'
  | 'REQUEST_AIRPORT_SERVICE'
  | 'VIEW_FILE';

const OPERATIONAL_ROLES: ReadonlySet<WorkerRole> = new Set([
  'FRONT_OFFICE',
  'ADMINISTRACION',
  'GERENCIA',
]);

const RENTAL_ROLE_POLICY: Readonly<Record<RentalAction, ReadonlySet<WorkerRole>>> = {
  CREATE: OPERATIONAL_ROLES,
  READ: new Set(['FRONT_OFFICE', 'ADMINISTRACION', 'GERENCIA', 'AUDITORIA', 'FINANZAS']),
  VALIDATE_DOCUMENTS: OPERATIONAL_ROLES,
  REGISTER_ALCOHOL_TEST: OPERATIONAL_ROLES,
  EVALUATE_NOTARY: OPERATIONAL_ROLES,
  // TDD-03-alquiler.md §16 y SDD §11.2: evaluación y excepción notarial aprobable exclusivamente por Gerencia
  APPROVE_NOTARY_EXCEPTION: new Set(['GERENCIA']),
  FORMALIZE_CONTRACT: OPERATIONAL_ROLES,
  COMPLETE_DELIVERY: OPERATIONAL_ROLES,
  // Mismo rol que completar entrega: quien hace el checklist sube su evidencia.
  UPLOAD_EVIDENCE: OPERATIONAL_ROLES,
  REQUEST_EXTENSION: OPERATIONAL_ROLES,
  // BR-ALQ-012/013: autorizar/rechazar una ampliacion compromete disponibilidad de flota y garantia -> Gerencia.
  AUTHORIZE_EXTENSION: new Set(['GERENCIA']),
  REJECT_EXTENSION: new Set(['GERENCIA']),
  // BR-DOC-002: cambiar la plantilla de contrato vigente de una empresa afecta
  // todos los alquileres nuevos que se formalicen - restringido a Admin/Gerencia.
  MANAGE_CONTRACT_TEMPLATES: new Set(['GERENCIA', 'ADMINISTRACION']),
  // BR-ALQ-013: falta grave compromete el 100% de la garantia del cliente y su estado "rojo" -> Gerencia.
  REPORT_EXTENSION_BREACH: new Set(['GERENCIA']),
  // DEC-ALQ-CANCEL-001 (22-oct-2026): cancelar antes de la entrega (documentos invalidos / cliente rechaza notaria) lo hace el personal operativo.
  CANCEL: OPERATIONAL_ROLES,
  REQUEST_AIRPORT_SERVICE: new Set(['GERENCIA', 'ADMINISTRACION']),
  // BR-EXP-004: nace denegado para todos los roles en la v0; solo PLATFORM_ADMIN lo tiene; se activa a mano en ADM-02.
  VIEW_FILE: new Set(),
};

// ROLES DINAMICOS (fase 2): esta politica ya NO decide en runtime; solo SIEMBRA la version 0 de la matriz ADM-02
// (key de rol de sistema -> role_id). Sin atajo PLATFORM_ADMIN: su "todo permitido" es una fila sembrada.
export function assertRentalRoleAllowed(role: WorkerRole, action: RentalAction): void {
  const allowedRoles = RENTAL_ROLE_POLICY[action];
  if (!allowedRoles || !allowedRoles.has(role)) {
    throw new ForbiddenException({
      code: 'ROLE_NOT_ALLOWED',
      detail: `El rol ${role} no tiene permiso para realizar la accion ${action} sobre un Alquiler.`,
    });
  }
}
