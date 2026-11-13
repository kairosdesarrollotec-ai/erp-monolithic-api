import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Storage } from '@google-cloud/storage';
import { ExpenseVoucherStoragePort } from '../../application/ports/expense-voucher-storage.port';
import {
  isLocalDevStorageEnabled,
  localDevStorageBaseUrl,
  localDevStorageDir,
} from '../../../../common/storage/local-dev-storage';
import {
  ExpenseStorageUnavailableError,
  ExpenseStorageVerificationError,
} from '../../domain/expense-errors';

@Injectable()
export class GcsExpenseVoucherService implements ExpenseVoucherStoragePort {
  private readonly storage: Storage | null;
  private readonly bucketName: string | null;

  constructor() {
    const bucketName = process.env.GCS_BUCKET_NAME;
    const clientEmail = process.env.GCS_CLIENT_EMAIL ?? process.env.FIREBASE_CLIENT_EMAIL;
    const privateKey = (process.env.GCS_PRIVATE_KEY ?? process.env.FIREBASE_PRIVATE_KEY)?.replace(
      /\\n/g,
      '\n',
    );
    const projectId = process.env.FIREBASE_PROJECT_ID;

    if (!bucketName || !clientEmail || !privateKey || !projectId) {
      this.storage = null;
      this.bucketName = null;
      return;
    }

    this.bucketName = bucketName;
    this.storage = new Storage({
      projectId,
      credentials: { client_email: clientEmail, private_key: privateKey },
    });
  }

  private ensureStorageAvailable(): 'gcs' | 'local' {
    if (this.storage && this.bucketName) {
      return 'gcs';
    }
    if (isLocalDevStorageEnabled()) {
      return 'local';
    }
    throw new ExpenseStorageUnavailableError();
  }

  async generateSignedUploadUrl(params: {
    companyId: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
  }): Promise<{
    documentId: string;
    uploadUrl: string;
    expiresAt: Date;
    headers: Record<string, string>;
  }> {
    const mode = this.ensureStorageAvailable();
    const documentId = randomUUID();
    const objectKey = `expenses/${params.companyId}/${documentId}`;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const headers = { 'x-goog-content-length-range': '1,12582912' };

    if (mode === 'local') {
      const url = `${localDevStorageBaseUrl()}${objectKey}`;
      return { documentId, uploadUrl: url, expiresAt, headers };
    }

    try {
      const [uploadUrl] = await this.storage!
        .bucket(this.bucketName!)
        .file(objectKey)
        .getSignedUrl({
          version: 'v4',
          action: 'write',
          expires: expiresAt,
          contentType: params.contentType,
          extensionHeaders: headers,
        });

      return { documentId, uploadUrl, expiresAt, headers };
    } catch (err) {
      throw new ExpenseStorageUnavailableError(
        `Error al generar URL firmada de subida en Cloud Storage: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async exists(params: {
    companyId: string;
    voucherDocumentId: string;
  }): Promise<boolean> {
    const meta = await this.getMetadata(params);
    return meta !== null;
  }

  async getMetadata(params: {
    companyId: string;
    voucherDocumentId: string;
  }): Promise<{ sizeBytes: number; contentType: string } | null> {
    const mode = this.ensureStorageAvailable();

    if (mode === 'gcs') {
      const objectKey = `expenses/${params.companyId}/${params.voucherDocumentId}`;
      try {
        const file = this.storage!.bucket(this.bucketName!).file(objectKey);
        const [exists] = await file.exists();
        if (!exists) {
          return null;
        }
        const [gcsMeta] = await file.getMetadata();
        const sizeBytes = Number(gcsMeta.size ?? 0);
        const contentType = gcsMeta.contentType ?? 'application/octet-stream';
        return { sizeBytes, contentType };
      } catch (err) {
        throw new ExpenseStorageVerificationError(
          'Error de infraestructura al verificar el comprobante en Cloud Storage.',
          err,
        );
      }
    }

    // Modo local explícito: comprobar existencia en disco bajo la carpeta de la empresa
    const localDir = path.join(localDevStorageDir(), 'expenses', params.companyId);
    const directFile = path.join(localDir, params.voucherDocumentId);
    let targetFile: string | null = null;

    if (fs.existsSync(directFile)) {
      targetFile = directFile;
    } else if (fs.existsSync(localDir)) {
      const files = fs.readdirSync(localDir);
      const match = files.find(
        (f) => f === params.voucherDocumentId || f.startsWith(`${params.voucherDocumentId}.`),
      );
      if (match) {
        targetFile = path.join(localDir, match);
      }
    }

    if (!targetFile) {
      return null;
    }

    const stat = fs.statSync(targetFile);
    let contentType = 'application/pdf';
    const ext = path.extname(targetFile).toLowerCase();

    if (ext === '.jpg' || ext === '.jpeg') {
      contentType = 'image/jpeg';
    } else if (ext === '.png') {
      contentType = 'image/png';
    } else if (ext === '.pdf') {
      contentType = 'application/pdf';
    } else if (ext === '.zip') {
      contentType = 'application/zip';
    } else {
      // Si no tiene extensión, comprobar sidecar .meta.json
      const metaPath = `${targetFile}.meta.json`;
      if (fs.existsSync(metaPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          if (parsed.contentType) contentType = parsed.contentType;
          if (typeof parsed.sizeBytes === 'number') {
            return { sizeBytes: parsed.sizeBytes, contentType };
          }
        } catch {
          // Si el JSON falla, continuar con detección por magic bytes
        }
      }

      // Detección por magic bytes si hay contenido en el archivo
      if (stat.size >= 4) {
        const fd = fs.openSync(targetFile, 'r');
        const buffer = Buffer.alloc(8);
        const bytesRead = fs.readSync(fd, buffer, 0, 8, 0);
        fs.closeSync(fd);
        if (bytesRead >= 4) {
          if (buffer.subarray(0, 4).toString() === '%PDF') {
            contentType = 'application/pdf';
          } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
            contentType = 'image/jpeg';
          } else if (buffer.subarray(0, 4).toString('hex') === '89504e47') {
            contentType = 'image/png';
          } else if (buffer.subarray(0, 4).toString() === 'PK\x03\x04') {
            contentType = 'application/zip';
          }
        }
      }
    }

    return { sizeBytes: stat.size, contentType };
  }

  async generateSignedReadUrl(params: {
    companyId: string;
    voucherDocumentId: string;
    fileType?: string | null;
  }): Promise<string> {
    const mode = this.ensureStorageAvailable();
    const objectKey = `expenses/${params.companyId}/${params.voucherDocumentId}`;

    if (mode === 'local') {
      return `${localDevStorageBaseUrl()}${objectKey}`;
    }

    try {
      const [signedUrl] = await this.storage!
        .bucket(this.bucketName!)
        .file(objectKey)
        .getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: Date.now() + 60 * 60 * 1000,
        });
      return signedUrl;
    } catch (err) {
      throw new ExpenseStorageVerificationError(
        'Error al generar URL firmada de lectura en Cloud Storage.',
        err,
      );
    }
  }
}
