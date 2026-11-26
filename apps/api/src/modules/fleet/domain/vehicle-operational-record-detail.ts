/**
 * Texto de detalle de un registro operativo de flota (columna "Detalle" del legajo digital).
 * Prioridad: observaciones top-level, luego campos conocidos de `data` según el formato
 * (RIO: descripcion; RLV: observaciones/tipoLimpieza/costo; Mantenimiento: motivoIngreso/tipo/taller).
 * Devuelve null si no hay nada que mostrar; es de solo lectura y no altera `data`.
 */
function text(value: unknown): string | null {
  if (typeof value === 'string') {
    const t = value.trim();
    return t.length > 0 ? t : null;
  }
  return null;
}

function money(value: unknown): string | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? `S/ ${value.toFixed(2)}` : null;
}

export function deriveOperationalRecordDetail(
  formatType: string,
  observations: string | null | undefined,
  data: Record<string, unknown> | null | undefined,
): string | null {
  const d = data ?? {};
  const direct = text(observations) ?? text(d.descripcion) ?? text(d.motivoIngreso);
  if (direct) return direct;

  if (formatType === 'FORMATO_07_RLV') {
    const parts = [text(d.observaciones), text(d.tipoLimpieza), money(d.costo)].filter(Boolean);
    return parts.length ? parts.join(' - ') : null;
  }
  if (formatType === 'FORMATO_09_MANTENIMIENTO') {
    const parts = [text(d.tipoMantenimiento), text(d.nombreTaller), money(d.costoTotal)].filter(Boolean);
    return parts.length ? parts.join(' - ') : null;
  }
  return text(d.observaciones);
}
