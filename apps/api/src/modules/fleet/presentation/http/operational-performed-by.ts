/**
 * El responsable de un registro operativo es SIEMPRE el usuario autenticado (uid).
 * El nombre escrito en el formulario se conserva aparte en `data.responsable`
 * (ver `withTypedResponsable`), de modo que el listado muestre el usuario real
 * y el detalle no pierda lo digitado.
 * Sin uid (caso defensivo) se conserva el valor recibido.
 */
export function resolveOperationalPerformedBy(
  performedBy: string,
  _processType: string | undefined,
  firebaseUid: string,
): string {
  return firebaseUid ? firebaseUid : performedBy;
}

/** Conserva el nombre escrito como `data.responsable` sin pisar uno ya enviado. */
export function withTypedResponsable(
  data: Record<string, unknown> | undefined,
  typedName: string | undefined,
): Record<string, unknown> {
  const base = { ...(data ?? {}) };
  const typed = typedName?.trim();
  const current = base.responsable;
  if (typed && (typeof current !== 'string' || !current.trim())) {
    base.responsable = typed;
  }
  return base;
}
