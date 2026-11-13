import * as fs from 'fs';
import * as path from 'path';
import { GcsExpenseVoucherService } from './gcs-expense-voucher.service';
import {
  ExpenseStorageUnavailableError,
  ExpenseStorageVerificationError,
} from '../../domain/expense-errors';
import { localDevStorageDir } from '../../../../common/storage/local-dev-storage';

describe('GcsExpenseVoucherService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GCS_BUCKET_NAME;
    delete process.env.GCS_CLIENT_EMAIL;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.GCS_PRIVATE_KEY;
    delete process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.LOCAL_STORAGE_ENABLED;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  function createServiceWithMockStorage(fileOverrides: Record<string, any> = {}) {
    const service = new GcsExpenseVoucherService();
    const fileMock = {
      exists: jest.fn().mockResolvedValue([true]),
      getMetadata: jest.fn().mockResolvedValue([{ size: '2048', contentType: 'application/pdf' }]),
      getSignedUrl: jest
        .fn()
        .mockResolvedValue(['https://storage.googleapis.com/test-bucket/signed-url']),
      ...fileOverrides,
    };
    const bucketMock = {
      file: jest.fn().mockReturnValue(fileMock),
    };
    const storageMock = {
      bucket: jest.fn().mockReturnValue(bucketMock),
    };
    (service as any).storage = storageMock;
    (service as any).bucketName = 'test-bucket';
    return { service, storageMock, bucketMock, fileMock };
  }

  describe('(a) Sin credenciales y sin modo local explicito', () => {
    it('lanza ExpenseStorageUnavailableError al generar URL firmada de subida', async () => {
      const service = new GcsExpenseVoucherService();
      await expect(
        service.generateSignedUploadUrl({
          companyId: 'comp-1',
          fileName: 'factura.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(ExpenseStorageUnavailableError);
    });

    it('lanza ExpenseStorageUnavailableError al verificar existencia o metadata', async () => {
      const service = new GcsExpenseVoucherService();
      await expect(
        service.exists({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-1',
        }),
      ).rejects.toThrow(ExpenseStorageUnavailableError);

      await expect(
        service.getMetadata({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-1',
        }),
      ).rejects.toThrow(ExpenseStorageUnavailableError);
    });

    it('lanza ExpenseStorageUnavailableError al generar URL firmada de lectura', async () => {
      const service = new GcsExpenseVoucherService();
      await expect(
        service.generateSignedReadUrl({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-1',
        }),
      ).rejects.toThrow(ExpenseStorageUnavailableError);
    });
  });

  describe('(b) Error de GCS en exists o getMetadata y objeto ausente', () => {
    it('cuando el objeto no existe en GCS, exists devuelve false y getMetadata devuelve null', async () => {
      const { service, fileMock } = createServiceWithMockStorage({
        exists: jest.fn().mockResolvedValue([false]),
      });

      const existsResult = await service.exists({
        companyId: 'comp-1',
        voucherDocumentId: 'non-existent-doc',
      });
      expect(existsResult).toBe(false);

      const metaResult = await service.getMetadata({
        companyId: 'comp-1',
        voucherDocumentId: 'non-existent-doc',
      });
      expect(metaResult).toBeNull();
      expect(fileMock.getMetadata).not.toHaveBeenCalled();
    });

    it('cuando GCS file.exists() falla con error, lanza ExpenseStorageVerificationError', async () => {
      const gcsError = new Error('GCS connection timeout');
      const { service } = createServiceWithMockStorage({
        exists: jest.fn().mockRejectedValue(gcsError),
      });

      await expect(
        service.exists({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-err',
        }),
      ).rejects.toThrow(ExpenseStorageVerificationError);

      await expect(
        service.getMetadata({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-err',
        }),
      ).rejects.toThrow(ExpenseStorageVerificationError);
    });

    it('cuando GCS file.getMetadata() falla con error, lanza ExpenseStorageVerificationError', async () => {
      const gcsError = new Error('GCS metadata read error');
      const { service } = createServiceWithMockStorage({
        exists: jest.fn().mockResolvedValue([true]),
        getMetadata: jest.fn().mockRejectedValue(gcsError),
      });

      await expect(
        service.getMetadata({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-err-meta',
        }),
      ).rejects.toThrow(ExpenseStorageVerificationError);
    });

    it('cuando GCS file.getMetadata() tiene exito, devuelve sizeBytes y contentType', async () => {
      const { service, bucketMock } = createServiceWithMockStorage({
        exists: jest.fn().mockResolvedValue([true]),
        getMetadata: jest
          .fn()
          .mockResolvedValue([{ size: '1048576', contentType: 'image/jpeg' }]),
      });

      const meta = await service.getMetadata({
        companyId: 'comp-1',
        voucherDocumentId: 'doc-ok',
      });

      expect(bucketMock.file).toHaveBeenCalledWith('expenses/comp-1/doc-ok');
      expect(meta).toEqual({
        sizeBytes: 1048576,
        contentType: 'image/jpeg',
      });
    });
  });

  describe('(c) URL firmada con extensionHeaders y retorno de headers', () => {
    it('incluye x-goog-content-length-range: 1,12582912 y devuelve headers en la respuesta', async () => {
      const { service, fileMock, bucketMock } = createServiceWithMockStorage({
        getSignedUrl: jest
          .fn()
          .mockResolvedValue(['https://storage.googleapis.com/test-bucket/upload-target']),
      });

      const result = await service.generateSignedUploadUrl({
        companyId: 'comp-corp',
        fileName: 'factura.pdf',
        contentType: 'application/pdf',
        sizeBytes: 5000,
      });

      expect(bucketMock.file).toHaveBeenCalledWith(
        expect.stringMatching(/^expenses\/comp-corp\/[0-9a-f-]+$/),
      );
      expect(fileMock.getSignedUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          version: 'v4',
          action: 'write',
          contentType: 'application/pdf',
          extensionHeaders: {
            'x-goog-content-length-range': '1,12582912',
          },
        }),
      );
      expect(result.uploadUrl).toBe('https://storage.googleapis.com/test-bucket/upload-target');
      expect(result.headers).toEqual({
        'x-goog-content-length-range': '1,12582912',
      });
      expect(result.documentId).toBeDefined();
      expect(result.expiresAt).toBeInstanceOf(Date);
    });

    it('si getSignedUrl de subida falla, lanza ExpenseStorageUnavailableError', async () => {
      const { service } = createServiceWithMockStorage({
        getSignedUrl: jest.fn().mockRejectedValue(new Error('GCS signing quota exceeded')),
      });

      await expect(
        service.generateSignedUploadUrl({
          companyId: 'comp-corp',
          fileName: 'factura.pdf',
          contentType: 'application/pdf',
          sizeBytes: 5000,
        }),
      ).rejects.toThrow(ExpenseStorageUnavailableError);
    });
  });

  describe('(d) Modo local explicito: exists solo si el archivo existe en disco', () => {
    const testCompanyId = 'comp-local-test';
    const testDocId = 'local-voucher-doc-123';
    let localExpensesDir: string;

    beforeEach(() => {
      process.env.LOCAL_STORAGE_ENABLED = 'true';
      process.env.NODE_ENV = 'development';
      process.env.API_BASE_URL = 'http://localhost:3000';

      localExpensesDir = path.join(localDevStorageDir(), 'expenses', testCompanyId);
      if (fs.existsSync(localExpensesDir)) {
        fs.rmSync(localExpensesDir, { recursive: true, force: true });
      }
    });

    afterEach(() => {
      if (fs.existsSync(localExpensesDir)) {
        fs.rmSync(localExpensesDir, { recursive: true, force: true });
      }
    });

    it('devuelve false y null si el archivo NO existe en disco', async () => {
      const service = new GcsExpenseVoucherService();

      const exists = await service.exists({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(exists).toBe(false);

      const meta = await service.getMetadata({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(meta).toBeNull();
    });

    it('devuelve true y metadata correcta cuando el archivo si existe en disco con extension', async () => {
      fs.mkdirSync(localExpensesDir, { recursive: true });
      const targetFilePath = path.join(localExpensesDir, `${testDocId}.pdf`);
      fs.writeFileSync(targetFilePath, Buffer.from('%PDF-1.4 test voucher content'));

      const service = new GcsExpenseVoucherService();

      const exists = await service.exists({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(exists).toBe(true);

      const meta = await service.getMetadata({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(meta).not.toBeNull();
      expect(meta?.contentType).toBe('application/pdf');
      expect(meta?.sizeBytes).toBeGreaterThan(0);
    });

    it('soporta deteccion con sidecar .meta.json y magic bytes', async () => {
      fs.mkdirSync(localExpensesDir, { recursive: true });
      const targetFilePath = path.join(localExpensesDir, testDocId);
      // Escribir magic bytes de PNG
      fs.writeFileSync(
        targetFilePath,
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]),
      );

      const service = new GcsExpenseVoucherService();

      const meta = await service.getMetadata({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(meta?.contentType).toBe('image/png');

      // Ahora probar con sidecar .meta.json
      fs.writeFileSync(
        `${targetFilePath}.meta.json`,
        JSON.stringify({ contentType: 'application/pdf', sizeBytes: 512 }),
      );
      const metaWithSidecar = await service.getMetadata({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(metaWithSidecar?.contentType).toBe('application/pdf');
      expect(metaWithSidecar?.sizeBytes).toBe(512);
    });

    it('genera URLs locales de subida y lectura en modo local', async () => {
      const service = new GcsExpenseVoucherService();

      const uploadResult = await service.generateSignedUploadUrl({
        companyId: testCompanyId,
        fileName: 'recibo.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1000,
      });
      expect(uploadResult.uploadUrl).toContain(`http://localhost:3000/dev-storage/expenses/${testCompanyId}/`);
      expect(uploadResult.headers).toEqual({
        'x-goog-content-length-range': '1,12582912',
      });

      const readUrl = await service.generateSignedReadUrl({
        companyId: testCompanyId,
        voucherDocumentId: testDocId,
      });
      expect(readUrl).toBe(`http://localhost:3000/dev-storage/expenses/${testCompanyId}/${testDocId}`);
    });
  });

  describe('(e) URL firmada de lectura: no cae a publica si falla la firma y propaga el error', () => {
    it('lanza ExpenseStorageVerificationError y no cae a URL publica cuando getSignedUrl rechaza', async () => {
      const signingError = new Error('IAM permission denied for service account');
      const { service } = createServiceWithMockStorage({
        getSignedUrl: jest.fn().mockRejectedValue(signingError),
      });

      await expect(
        service.generateSignedReadUrl({
          companyId: 'comp-1',
          voucherDocumentId: 'doc-read-err',
        }),
      ).rejects.toThrow(ExpenseStorageVerificationError);
    });

    it('devuelve la URL firmada generada cuando getSignedUrl tiene exito', async () => {
      const expectedSignedUrl =
        'https://storage.googleapis.com/test-bucket/expenses/comp-1/doc-ok?GoogleAccessId=service-acc&Signature=xyz';
      const { service, fileMock, bucketMock } = createServiceWithMockStorage({
        getSignedUrl: jest.fn().mockResolvedValue([expectedSignedUrl]),
      });

      const readUrl = await service.generateSignedReadUrl({
        companyId: 'comp-1',
        voucherDocumentId: 'doc-ok',
      });

      expect(bucketMock.file).toHaveBeenCalledWith('expenses/comp-1/doc-ok');
      expect(fileMock.getSignedUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          version: 'v4',
          action: 'read',
        }),
      );
      expect(readUrl).toBe(expectedSignedUrl);
    });
  });

  describe('Inicializacion con variables de entorno de credenciales completas', () => {
    it('inicializa bucketName y storage cuando las variables de entorno estan presentes', () => {
      process.env.GCS_BUCKET_NAME = 'real-test-bucket';
      process.env.GCS_CLIENT_EMAIL = 'sa@project.iam.gserviceaccount.com';
      process.env.GCS_PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\\nfake-key\\n-----END PRIVATE KEY-----';
      process.env.FIREBASE_PROJECT_ID = 'kairos-test-project';

      const service = new GcsExpenseVoucherService();
      expect((service as any).bucketName).toBe('real-test-bucket');
      expect((service as any).storage).not.toBeNull();
    });
  });
});
