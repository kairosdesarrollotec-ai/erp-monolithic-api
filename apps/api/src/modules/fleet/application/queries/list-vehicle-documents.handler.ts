import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { limaTodayString } from '../../../../common/time/lima-time';
import { RegisteredByAuditService } from '../../../audit/application/services/registered-by-audit.service';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { VehiclePhotoStoragePort } from '../ports/vehicle-photo-storage.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { VEHICLE_DOCUMENT_TYPES } from '../../domain/vehicle-document';
import { VehicleDocumentItem, buildVehicleDocumentItem } from './vehicle-document-item';

export interface ListVehicleDocumentsQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  vehicleId: string;
}

/**
 * 18-dic-2026 (#64/#8): documentos del vehículo (siempre los 3 tipos) con estado según la fecha de hoy en Lima.
 * Permiso: FLEET.READ. `updatedByEmail` solo se resuelve si el actor tiene AUDIT.VIEW_ACTORS (regla H-N21); si no, null.
 */
@Injectable()
export class ListVehicleDocumentsHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FleetAccessService,
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly storage: VehiclePhotoStoragePort,
    private readonly clock: ClockPort,
    @Optional() private readonly registeredByAudit?: RegisteredByAuditService,
  ) {}

  async execute(query: ListVehicleDocumentsQuery): Promise<{ items: VehicleDocumentItem[] }> {
    const { context } = await this.access.authorize(
      { firebaseUid: query.firebaseUid, companyId: query.companyId, branchId: query.branchId },
      'READ',
    );

    const vehicle = await this.vehicles.findById(query.vehicleId, {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: `El vehículo con ID ${query.vehicleId} no fue encontrado en esta empresa.`,
      });
    }

    const rows = await this.prisma.vehicleDocument.findMany({ where: { vehicleId: vehicle.id } });

    let actors: Awaited<ReturnType<RegisteredByAuditService['resolveActors']>> | undefined;
    if (this.registeredByAudit && rows.length > 0) {
      const canView = await this.registeredByAudit.canViewActors({
        firebaseUid: query.firebaseUid,
        companyId: query.companyId,
        branchId: query.branchId,
      });
      if (canView) {
        actors = await this.registeredByAudit.resolveActors(
          rows.map((r) => r.updatedByUid),
          query.companyId,
        );
      }
    }

    const today = limaTodayString(this.clock.now());
    const items = await Promise.all(
      VEHICLE_DOCUMENT_TYPES.map(async (type) => {
        const row = rows.find((r) => r.type === type);
        if (!row) return buildVehicleDocumentItem(type, undefined, today);
        return buildVehicleDocumentItem(type, row, today, {
          signedFileUrl: await this.storage.generateSignedReadUrl(row.fileUrl),
          updatedByEmail: row.updatedByUid ? (actors?.get(row.updatedByUid)?.correo ?? null) : null,
        });
      }),
    );
    return { items };
  }
}
