/**
 * BDD-CON-001.md DAT-CON-004 - canal de contacto (enum informal
 * "WhatsApp/llamada/presencial/web/redes"). Distinto de `ChannelMode`
 * (modalidad PRESENCIAL/VIRTUAL de Reserva) - aqui `channel` es el canal
 * por el que el cliente contacto, no la modalidad de exhibicion del
 * vehiculo (esa es DAT-CON-006/CON-03, fuera del modelo de Inquiry, se
 * resuelve en el momento de mostrar el vehiculo, no se persiste aqui).
 */
export const INQUIRY_CHANNELS = [
  'WHATSAPP',
  'LLAMADA',
  'PRESENCIAL',
  'WEB',
  'REDES',
  'OFICINA',
  'TIKTOK',
  'INSTAGRAM',
  'FACEBOOK',
] as const;

export type InquiryChannel = (typeof INQUIRY_CHANNELS)[number];

/**
 * Canales que acepta el registro rapido (14-dic-2026): los de contacto directo
 * mas las redes concretas. `OFICINA` = el cliente llego a la oficina sin llamar
 * ni escribir antes. `REDES`, `WEB` y `PRESENCIAL` se conservan solo por los
 * registros anteriores y por el flujo de Nueva consulta.
 */
export const QUICK_INQUIRY_CHANNELS = [
  'WHATSAPP',
  'LLAMADA',
  'OFICINA',
  'TIKTOK',
  'INSTAGRAM',
  'FACEBOOK',
] as const satisfies readonly InquiryChannel[];
