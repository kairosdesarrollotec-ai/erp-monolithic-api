export abstract class VehiclePhotoStoragePort {
  abstract generateSignedUploadUrl(params: {
    companyId: string;
    contentType: 'image/jpeg' | 'image/webp';
  }): Promise<{ uploadUrl: string; objectUrl: string }>;

  /** 18-dic-2026 (#64/#8): URL firmada de subida de documentos del vehículo (PDF/JPG/PNG/WEBP) bajo `vehicle-documents/<empresa>/<vehículo>/`. */
  abstract generateSignedDocumentUploadUrl(params: {
    companyId: string;
    vehicleId: string;
    documentType: string;
    contentType: string;
    extension: string;
  }): Promise<{ uploadUrl: string; objectUrl: string }>;

  abstract generateSignedReadUrl(objectUrl: string): Promise<string>;
}
