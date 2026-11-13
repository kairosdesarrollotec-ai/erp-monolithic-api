/**
 * BR-EXP-005 / PN-VR-06: Código del expediente idéntico al código del alquiler.
 * Formato estándar: ALQ- + los 8 primeros caracteres del id (UUID) en mayúsculas.
 * Helper único para evitar cálculos duplicados en el backend.
 */
export function formatRentalCode(rentalId: string | null | undefined): string {
  if (!rentalId) return '';
  const trimmed = rentalId.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('ALQ-')) return trimmed;
  const first8 = trimmed.replace(/-/g, '').slice(0, 8);
  return `ALQ-${first8.toUpperCase()}`;
}
