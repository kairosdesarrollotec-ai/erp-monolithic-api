/**
 * N13 (pruebas Chrome 07-dic, ronda 3): el tipo de archivo debe corresponder al documento que se sube.
 * La reserva aceptaba imágenes como «Video 360° del vehículo» y videos como DNI.
 * - VIDEO_360: solo video (mp4/webm).
 * - Cualquier otro documento: imagen o PDF (nunca video).
 */
const VIDEO_CONTENT_TYPES = new Set(['video/mp4', 'video/webm']);

export type ContentTypeCheck = { ok: true } | { ok: false; expected: 'video' | 'image_or_pdf' };

export function checkReservationDocumentContent(documentType: string, contentType: string): ContentTypeCheck {
  const isVideo = VIDEO_CONTENT_TYPES.has(contentType);
  if (documentType === 'VIDEO_360') {
    return isVideo ? { ok: true } : { ok: false, expected: 'video' };
  }
  return isVideo ? { ok: false, expected: 'image_or_pdf' } : { ok: true };
}
