export abstract class ExpenseVoucherStoragePort {
  /**
   * Genera una URL firmada de subida (PUT) para el comprobante del gasto.
   * La ruta de almacenamiento es expenses/{companyId}/{documentId}.
   */
  abstract generateSignedUploadUrl(params: {
    companyId: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
  }): Promise<{
    documentId: string;
    uploadUrl: string;
    expiresAt: Date;
    headers: Record<string, string>;
  }>;

  /**
   * Comprueba si el comprobante existe en la ruta de almacenamiento de la empresa.
   */
  abstract exists(params: {
    companyId: string;
    voucherDocumentId: string;
  }): Promise<boolean>;

  /**
   * Obtiene metadatos reales del objeto (tamaño en bytes y contentType).
   * Devuelve null si el objeto no existe en el almacenamiento de la empresa.
   */
  abstract getMetadata(params: {
    companyId: string;
    voucherDocumentId: string;
  }): Promise<{ sizeBytes: number; contentType: string } | null>;

  /**
   * Genera la URL de lectura/descarga para el comprobante del gasto.
   * En producción/staging genera una URL firmada de GCS con TTL de 60 minutos.
   * En entorno de desarrollo local con LOCAL_STORAGE_ENABLED=true genera la URL local.
   */
  abstract generateSignedReadUrl(params: {
    companyId: string;
    voucherDocumentId: string;
    fileType?: string | null;
  }): Promise<string>;
}
