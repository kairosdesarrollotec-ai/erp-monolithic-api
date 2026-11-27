import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { FleetAccessService } from '../services/fleet-access.service';
import { VehiclePhotoStoragePort } from '../ports/vehicle-photo-storage.port';

export interface GetVehicleOperationalRecordDocumentQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  recordId: string;
}

export interface VehicleOperationalRecordDocumentResult {
  recordId: string;
  formatType: string;
  documentUrl: string;
}

@Injectable()
export class GetVehicleOperationalRecordDocumentHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    private readonly photoStorage: VehiclePhotoStoragePort,
  ) {}

  async execute(query: GetVehicleOperationalRecordDocumentQuery): Promise<VehicleOperationalRecordDocumentResult> {
    const { scope } = await this.access.authorize(
      {
        firebaseUid: query.firebaseUid,
        companyId: query.companyId,
        branchId: query.branchId,
      },
      'VIEW_VEHICLE_OPERATIONAL_FORMAT',
    );

    const record = await this.prisma.vehicleOperationalRecord.findFirst({
      where: {
        id: query.recordId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });

    if (!record) {
      throw new NotFoundException({
        code: 'OPERATIONAL_RECORD_NOT_FOUND',
        detail: 'Registro operativo no encontrado en la empresa.',
      });
    }

    const data = (record.data ?? {}) as Record<string, unknown>;
    const rawUrl = (data.documentUrl ?? data.fileUrl ?? data.photoUrl ?? data.url ?? data.objectUrl) as string | undefined;

    if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
      throw new NotFoundException({
        code: 'OPERATIONAL_DOCUMENT_NOT_FOUND',
        detail: 'El registro operativo no cuenta con un documento o archivo adjunto.',
      });
    }

    const documentUrl = await this.photoStorage.generateSignedReadUrl(rawUrl);

    return {
      recordId: record.id,
      formatType: record.formatType,
      documentUrl,
    };
  }
}
