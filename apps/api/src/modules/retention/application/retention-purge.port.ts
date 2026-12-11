export type RetentionTarget =
  | 'IDEMPOTENCY_KEYS'
  | 'OUTBOX_PROCESSED'
  | 'OUTBOX_DEAD_LETTER'
  /** dashboard_items ya vistos (dismissed_at no nulo y anterior al corte). Los NO vistos (dismissed_at nulo) NUNCA se purgan. */
  | 'DASHBOARD_ITEMS_SEEN'
  /** Sesiones de uso del servidor anteriores al plazo de retención (Fase 2 punto 5.1: 12 meses = 365 días). */
  | 'USER_SESSIONS';

/**
 * Borra como máximo `limit` filas de `target` anteriores a `cutoff` y devuelve cuántas borró.
 * Debe ser seguro entre instancias concurrentes (filas disjuntas) e idempotente.
 */
export abstract class RetentionPurgePort {
  abstract purgeBatch(target: RetentionTarget, cutoff: Date, limit: number): Promise<number>;
}
