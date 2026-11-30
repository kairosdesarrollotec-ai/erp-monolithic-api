import { GcsRentalEvidenceService } from './gcs-rental-evidence.service';
import { ServiceUnavailableException } from '@nestjs/common';

describe('GcsRentalEvidenceService (ALQ-09 - Storage de Evidencias)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('lanza ServiceUnavailableException si GCS no esta configurado y local storage no esta habilitado', async () => {
    delete process.env.GCS_BUCKET_NAME;
    delete process.env.LOCAL_STORAGE_ENABLED;

    const service = new GcsRentalEvidenceService();

    await expect(
      service.generateSignedUploadUrl({
        companyId: 'comp-1',
        rentalId: 'rent-1',
        type: 'PHOTO',
        zone: 'FRONT',
        contentType: 'image/jpeg',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('en modo local dev genera uploadTarget local con endpoint dev-storage', async () => {
    delete process.env.GCS_BUCKET_NAME;
    process.env.LOCAL_STORAGE_ENABLED = 'true';
    process.env.NODE_ENV = 'development';
    process.env.API_BASE_URL = 'http://localhost:3000';

    const service = new GcsRentalEvidenceService();
    const result = await service.generateSignedUploadUrl({
      companyId: 'comp-1',
      rentalId: 'rent-1',
      type: 'VIDEO',
      zone: 'ALCOHOL_TEST',
      contentType: 'video/mp4',
    });

    expect(result.uploadUrl).toContain('http://localhost:3000/dev-storage/rental-evidence');
    expect(result.objectUrl).toContain('http://localhost:3000/dev-storage/rental-evidence');
    expect(result.objectUrl).toContain('rental-evidence/comp-1/rent-1/video/alcohol-test');
    expect(result.objectUrl).toMatch(/\.mp4$/);
  });

  it('signReadUrl devuelve la URL directa en modo local dev', async () => {
    process.env.LOCAL_STORAGE_ENABLED = 'true';
    process.env.NODE_ENV = 'development';
    process.env.API_BASE_URL = 'http://localhost:3000';

    const service = new GcsRentalEvidenceService();
    const testUrl = 'http://localhost:3000/dev-storage/file/test.mp4';
    const signed = await service.signReadUrl(testUrl);

    expect(signed).toBe(testUrl);
  });
});
