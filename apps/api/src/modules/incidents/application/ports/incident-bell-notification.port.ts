import type { WorkerRole } from '../../../users/domain/worker-role';

export interface IncidentBellNotificationInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  /** Roles de sistema destinatarios; se notifica a cada usuario con una asignación vigente a ese rol en la empresa/sede. */
  roles: readonly WorkerRole[];
  notificationType: string;
  title: string;
  deepLink: string;
  /** Prefijo de la clave natural; la fila final es `${sourceEventPrefix}:${firebaseUid}` (idempotente por destinatario). */
  sourceEventPrefix: string;
  isEscalated?: boolean;
}

/**
 * O-47: toda incidencia con severidad GRAVE genera una notificación a Gerencia (campana) al registrarse.
 */
export abstract class IncidentBellNotificationPort {
  /** Devuelve las filas realmente creadas. */
  abstract notifyRoles(input: IncidentBellNotificationInput): Promise<number>;
}
