/**
 * API-1 / A4 (2-dic-2026): Extrae el objectKey de una URL de GCS perteneciente al bucket configurado.
 * Soporta ambos esquemas almacenados en BD:
 * - https://storage.googleapis.com/<bucket>/<objectKey>
 * - gs://<bucket>/<objectKey>
 */
export function extractGcsObjectKey(objectUrl: string, bucketName: string): string | null {
  if (!objectUrl || !bucketName) return null;

  const httpsPrefix = `https://storage.googleapis.com/${bucketName}/`;
  if (objectUrl.startsWith(httpsPrefix)) {
    const rest = objectUrl.slice(httpsPrefix.length);
    const qIdx = rest.indexOf('?');
    const key = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
    return key.length > 0 ? key : null;
  }

  const gsPrefix = `gs://${bucketName}/`;
  if (objectUrl.startsWith(gsPrefix)) {
    const key = objectUrl.slice(gsPrefix.length);
    return key.length > 0 ? key : null;
  }

  return null;
}

export function isGsUri(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.startsWith('gs://');
}
