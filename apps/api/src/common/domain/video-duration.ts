/**
 * Cierre Ola 2 (1-dic-2026, T3): Duración mínima exigida para videos del checklist
 * audiovisual del vehículo (entrega y devolución).
 *
 * El valor por defecto es 180 segundos (3 minutos; antes 300 s, decisión de Gerencia dic-2026) y puede sobreescribirse por
 * variable de entorno `MIN_CHECKLIST_VIDEO_SECONDS` (entero positivo).
 *
 * Nota: la duración validada es la declarada por el cliente (`durationSeconds`);
 * no sustituye inspección del archivo multimedia en el servidor.
 */
export const MIN_CHECKLIST_VIDEO_SECONDS = 180;

export function getMinChecklistVideoSeconds(): number {
  const raw = process.env.MIN_CHECKLIST_VIDEO_SECONDS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return MIN_CHECKLIST_VIDEO_SECONDS;
}
