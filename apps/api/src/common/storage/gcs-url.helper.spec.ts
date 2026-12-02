import { extractGcsObjectKey, isGsUri } from './gcs-url.helper';

describe('gcs-url.helper (API-1 / A4)', () => {
  it('extrae objectKey de URLs https://storage.googleapis.com y gs:// del bucket configurado', () => {
    expect(
      extractGcsObjectKey('https://storage.googleapis.com/kairos-prod/rental-evidence/c1/r1/reniec.pdf', 'kairos-prod'),
    ).toBe('rental-evidence/c1/r1/reniec.pdf');

    expect(
      extractGcsObjectKey('gs://kairos-prod/rental-evidence/c1/r1/biometric.pdf', 'kairos-prod'),
    ).toBe('rental-evidence/c1/r1/biometric.pdf');

    expect(
      extractGcsObjectKey('https://storage.googleapis.com/kairos-prod/a/b.jpg?X-Goog-Signature=abc', 'kairos-prod'),
    ).toBe('a/b.jpg');
  });

  it('rechaza URLs de otro bucket o esquemas desconocidos', () => {
    expect(extractGcsObjectKey('gs://other-bucket/secret.pdf', 'kairos-prod')).toBeNull();
    expect(extractGcsObjectKey('https://example.com/file.pdf', 'kairos-prod')).toBeNull();
    expect(isGsUri('gs://kairos-prod/file.pdf')).toBe(true);
    expect(isGsUri('https://storage.googleapis.com/kairos-prod/file.pdf')).toBe(false);
  });
});
