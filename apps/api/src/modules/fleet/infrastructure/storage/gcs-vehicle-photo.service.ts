import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';
import { VehiclePhotoStoragePort } from '../../application/ports/vehicle-photo-storage.port';
import { extractGcsObjectKey } from '../../../../common/storage/gcs-url.helper';

@Injectable()
export class GcsVehiclePhotoService implements VehiclePhotoStoragePort {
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

  async generateSignedUploadUrl(params: {
    companyId: string;
    contentType: 'image/jpeg' | 'image/webp';
  }): Promise<{ uploadUrl: string; objectUrl: string }> {
    if (!this.storage || !this.bucketName) {
      throw new ServiceUnavailableException(
        'GCS_BUCKET_NAME (o GCS_CLIENT_EMAIL / GCS_PRIVATE_KEY) no están configurados. Revisa las variables de entorno.',
      );
    }

    const ext = params.contentType === 'image/webp' ? 'webp' : 'jpg';
    const objectKey = `vehicle-photos/${params.companyId}/${crypto.randomUUID()}.${ext}`;

    const [uploadUrl] = await this.storage
      .bucket(this.bucketName)
      .file(objectKey)
      .getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: Date.now() + 15 * 60 * 1000,
        contentType: params.contentType,
      });

    const objectUrl = `https://storage.googleapis.com/${this.bucketName}/${objectKey}`;
    return { uploadUrl, objectUrl };
  }

  async generateSignedDocumentUploadUrl(params: {
    companyId: string;
    vehicleId: string;
    documentType: string;
    contentType: string;
    extension: string;
  }): Promise<{ uploadUrl: string; objectUrl: string }> {
    if (!this.storage || !this.bucketName) {
      throw new ServiceUnavailableException(
        'GCS_BUCKET_NAME (o GCS_CLIENT_EMAIL / GCS_PRIVATE_KEY) no están configurados. Revisa las variables de entorno.',
      );
    }

    const objectKey = `vehicle-documents/${params.companyId}/${params.vehicleId}/${params.documentType.toLowerCase()}-${crypto.randomUUID()}.${params.extension}`;

    const [uploadUrl] = await this.storage
      .bucket(this.bucketName)
      .file(objectKey)
      .getSignedUrl({
        version: 'v4',
        action: 'write',
        expires: Date.now() + 15 * 60 * 1000,
        contentType: params.contentType,
      });

    const objectUrl = `https://storage.googleapis.com/${this.bucketName}/${objectKey}`;
    return { uploadUrl, objectUrl };
  }

  async generateSignedReadUrl(objectUrl: string): Promise<string> {
    if (!this.storage || !this.bucketName) {
      return objectUrl;
    }

    const objectKey = extractGcsObjectKey(objectUrl, this.bucketName);
    if (!objectKey) {
      return objectUrl;
    }

    const [signedUrl] = await this.storage
      .bucket(this.bucketName)
      .file(objectKey)
      .getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: Date.now() + 15 * 60 * 1000,
      });

    return signedUrl;
  }
}
