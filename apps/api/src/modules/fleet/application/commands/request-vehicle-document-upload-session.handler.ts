import { Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { VehiclePhotoStoragePort } from '../ports/vehicle-photo-storage.port';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import {
  VEHICLE_DOCUMENT_MAX_BYTES,
  extensionForContentType,
  isAllowedVehicleDocumentContentType,
  isVehicleDocumentType,
} from '../../domain/vehicle-document';
import { VehicleDocumentFileInvalidError, VehicleDocumentTypeInvalidError } from '../../domain/fleet-errors';

export interface RequestVehicleDocumentUploadSessionCommand {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  vehicleId: string;
  type: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * 18-dic-2026 (#64/#8): URL firmada para subir la tarjeta de propiedad, el SOAT o la revisión técnica de un vehículo.
 * Mismo permiso que registrar el documento (FLEET.MANAGE_THIRD_PATH, el de los datos de plantilla). PDF/JPG/PNG/WEBP, máx. 10 MB.
 */
@Injectable()
export class RequestVehicleDocumentUploadSessionHandler {
  constructor(
    private readonly storage: VehiclePhotoStoragePort,
    private readonly access: FleetAccessService,
    private readonly vehicles: FleetVehicleRepositoryPort,
  ) {}

  async execute(command: RequestVehicleDocumentUploadSessionCommand): Promise<{ uploadUrl: string; objectUrl: string }> {
    const { context } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'MANAGE_THIRD_PATH',
    );

    if (!isVehicleDocumentType(command.type)) throw new VehicleDocumentTypeInvalidError();
    if (!isAllowedVehicleDocumentContentType(command.contentType)) throw new VehicleDocumentFileInvalidError();
    if (!Number.isFinite(command.sizeBytes) || command.sizeBytes < 1) {
      throw new VehicleDocumentFileInvalidError('El tamaño del archivo es inválido.');
    }
    if (command.sizeBytes > VEHICLE_DOCUMENT_MAX_BYTES) {
      throw new PayloadTooLargeException(
        `El archivo supera el tamaño máximo permitido de 10 MB (recibido: ${command.sizeBytes} bytes).`,
      );
    }

    const vehicle = await this.vehicles.findById(command.vehicleId, {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: `El vehículo con ID ${command.vehicleId} no fue encontrado en esta empresa.`,
      });
    }

    return this.storage.generateSignedDocumentUploadUrl({
      companyId: context.companyId,
      vehicleId: vehicle.id,
      documentType: command.type,
      contentType: command.contentType,
      extension: extensionForContentType(command.contentType),
    });
  }
}
