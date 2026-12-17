/**
 * Responsable de un formato operativo (Flota).
 * Los checklists de entrega y devolución (processType RENTAL/ENTREGA/RETURN/DEVOLUCION) envían un nombre de pantalla
 * que no se puede resolver a un usuario; se guarda el uid autenticado para que la lista muestre correo y nombre.
 * El modal de Flota (sin processType) conserva el nombre que escribe la persona.
 */
const CHECKLIST_PROCESS_TYPES = new Set(['RENTAL', 'ENTREGA', 'RETURN', 'DEVOLUCION']);

export function resolveOperationalPerformedBy(
  performedBy: string,
  processType: string | undefined,
  firebaseUid: string,
): string {
  const normalized = processType?.trim().toUpperCase();
  if (normalized && CHECKLIST_PROCESS_TYPES.has(normalized) && firebaseUid) {
    return firebaseUid;
  }
  return performedBy;
}
