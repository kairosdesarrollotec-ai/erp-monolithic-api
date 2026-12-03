import { BadGatewayException, Injectable, Logger, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';
import { TemplateStoragePort, TemplateUploadUrlParams, TemplateUploadUrlResult } from '../../application/ports/template-storage.port';
import { extractGcsObjectKey } from '../../../../common/storage/gcs-url.helper';

/** MIME types permitidos para plantillas (TDD-TPL-ADR-001). */
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

/**
 * TDD-TPL-ADR-001 — Implementación GCS del port de almacenamiento de plantillas.
 * Copia el patrón de gcs-vehicle-photo.service.ts (PROP-008).
 */
@Injectable()
export class GcsTemplateService implements TemplateStoragePort {
  private readonly logger = new Logger(GcsTemplateService.name);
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

  async generateSignedUploadUrl(params: TemplateUploadUrlParams): Promise<TemplateUploadUrlResult> {
    if (!this.storage || !this.bucketName) {
      throw new ServiceUnavailableException(
        'GCS_BUCKET_NAME (o GCS_CLIENT_EMAIL / GCS_PRIVATE_KEY) no están configurados. Revisa las variables de entorno.',
      );
    }

    if (!ALLOWED_MIME_TYPES.has(params.contentType)) {
      throw new UnprocessableEntityException(
        `Tipo de contenido no permitido: ${params.contentType}. Solo se aceptan application/pdf y application/vnd.openxmlformats-officedocument.wordprocessingml.document.`,
      );
    }

    const ext = params.contentType === 'application/pdf' ? 'pdf' : 'docx';
    const objectKey = `templates/${params.companyId}/${params.type}/${crypto.randomUUID()}.${ext}`;
    const expiresInMs = 15 * 60 * 1000;

    const [uploadUrl] = await this.storage
      .bucket(this.bucketName)
      .file(objectKey)
      .getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: Date.now() + expiresInMs,
        // H-02: no se firma x-goog-content-length-range. El front hace el PUT solo con
        // Content-Type y el CORS del bucket no admite ese header (mismo patrón que
        // gcs-rental-document.service.ts). El tamaño máximo (20 MB) se valida en el DTO.
        contentType: params.contentType,
      });

    const objectUrl = `https://storage.googleapis.com/${this.bucketName}/${objectKey}`;
    const expiresAt = new Date(Date.now() + expiresInMs);

    return { uploadUrl, objectUrl, expiresAt };
  }

  isValidGcsUrl(url: string): boolean {
    if (!this.bucketName) return false;
    const prefix = `https://storage.googleapis.com/${this.bucketName}/templates/`;
    return url.startsWith(prefix);
  }

  async generateSignedReadUrl(objectUrl: string): Promise<string> {
    if (!this.storage || !this.bucketName) {
      return objectUrl;
    }

    const rawKey = extractGcsObjectKey(objectUrl, this.bucketName);
    if (!rawKey) {
      return objectUrl;
    }

    const objectKey = decodeURIComponent(rawKey);

    try {
      const [signedUrl] = await this.storage
        .bucket(this.bucketName)
        .file(objectKey)
        .getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: Date.now() + 15 * 60 * 1000,
        });

      return signedUrl;
    } catch {
      return objectUrl;
    }
  }

  async downloadObject(objectUrl: string): Promise<Buffer> {
    if (!this.storage || !this.bucketName) {
      throw new BadGatewayException({
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
        detail: 'El servicio de almacenamiento de plantillas no está disponible.',
      });
    }

    const rawKey = extractGcsObjectKey(objectUrl, this.bucketName);
    if (!rawKey) {
      throw new BadGatewayException({
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
        detail: 'La ubicación de la plantilla no corresponde al almacenamiento configurado.',
      });
    }

    const objectKey = decodeURIComponent(rawKey);
    const startedAt = Date.now();
    try {
      const [buffer] = await this.storage.bucket(this.bucketName).file(objectKey).download();
      return buffer;
    } catch (err) {
      const errorCode =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : undefined;
      const errorMessage = err instanceof Error ? err.message : String(err);
      this.logger.error(
        JSON.stringify({
          event: 'contract_template_gcs_download_failed',
          objectKey,
          durationMs: Date.now() - startedAt,
          errorCode,
          errorMessage,
        }),
      );
      throw new BadGatewayException({
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
        detail: 'No se pudo descargar la plantilla de contrato desde el almacenamiento. Intenta nuevamente en unos segundos.',
        retryable: true,
      });
    }
  }
}
