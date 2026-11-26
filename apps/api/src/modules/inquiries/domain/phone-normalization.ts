/**
 * Normaliza teléfonos peruanos para búsqueda y almacenamiento en consultas rápidas.
 * Convención: si tiene 9 dígitos (móvil Perú), antepone +51.
 * Si ya tiene prefijo 51 con 11 dígitos, antepone +.
 * Devuelve tanto el valor normalizado con +51 como los dígitos locales para match flexible.
 */
export function normalizePeruvianPhone(phone: string): { normalized: string; localDigits: string } {
  const digits = phone.replace(/\D/g, '');
  let localDigits = digits;
  if (digits.startsWith('51') && digits.length === 11) {
    localDigits = digits.slice(2);
  }
  const normalized = `+51${localDigits}`;
  return { normalized, localDigits };
}
