import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  resolveActorFields,
  type ResolvedActor,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { FleetAccessService } from '../services/fleet-access.service';
import { deriveOperationalRecordDetail } from '../../domain/vehicle-operational-record-detail';
import type { VehicleOperationalRecordResult } from '../commands/record-vehicle-operational-format.handler';
import { VehiclePhotoStoragePort } from '../ports/vehicle-photo-storage.port';

export interface ListVehicleOperationalRecordsQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  vehicleId: string;
  formatType?: string;
  observationStatus?: string;
  severityGrade?: string;
  limit?: number;
  offset?: number;
}

export interface ListVehicleOperationalRecordsResult {
  items: VehicleOperationalRecordResult[];
  total: number;
}

@Injectable()
export class ListVehicleOperationalRecordsHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    @Optional() private readonly photoStorage?: VehiclePhotoStoragePort,
    @Optional() private readonly actorNameResolver?: UserActorNameResolverService,
  ) {}

  async execute(query: ListVehicleOperationalRecordsQuery): Promise<ListVehicleOperationalRecordsResult> {
    const { scope } = await this.access.authorize(
      {
        firebaseUid: query.firebaseUid,
        companyId: query.companyId,
        branchId: query.branchId,
      },
      'VIEW_VEHICLE_OPERATIONAL_FORMAT',
    );

    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: query.vehicleId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });

    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: 'Vehículo no encontrado en la empresa.',
      });
    }

    const where = {
      vehicleId: query.vehicleId,
      operatingCompanyId: scope.operatingCompanyId,
      ...(query.formatType ? { formatType: query.formatType } : {}),
      ...(query.observationStatus ? { observationStatus: query.observationStatus } : {}),
      ...(query.severityGrade ? { severityGrade: query.severityGrade } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vehicleOperationalRecord.findMany({
        where,
        orderBy: { performedAt: 'desc' },
        take: query.limit ?? 50,
        skip: query.offset ?? 0,
      }),
      this.prisma.vehicleOperationalRecord.count({ where }),
    ]);

    const actorUids = items
      .flatMap((r) => [r.subsanatedBy, r.performedBy])
      .filter((u): u is string => Boolean(u));
    const actorsMap: Map<string, ResolvedActor> | undefined =
      this.actorNameResolver && actorUids.length > 0
        ? await this.actorNameResolver.resolveActors(actorUids, scope.operatingCompanyId)
        : undefined;

    const mappedItems: VehicleOperationalRecordResult[] = await Promise.all(
      items.map(async (r) => {
        const data = (r.data ?? {}) as Record<string, unknown>;
        const rawUrl = (data.documentUrl ?? data.fileUrl ?? data.photoUrl ?? data.url ?? data.objectUrl) as string | undefined;
        let documentUrl: string | null = null;
        if (rawUrl && typeof rawUrl === 'string' && rawUrl.trim()) {
          documentUrl = this.photoStorage ? await this.photoStorage.generateSignedReadUrl(rawUrl) : rawUrl;
        }
        const subsanatedActor = resolveActorFields({
          uid: r.subsanatedBy,
          actorsMap,
          fallbackName: r.subsanatedByName,
        });
        const performedActor = resolveActorFields({
          uid: r.performedBy,
          actorsMap,
          fallbackName: r.performedBy,
        });

        return {
          id: r.id,
          vehicleId: r.vehicleId,
          formatType: r.formatType,
          processType: r.processType,
          processId: r.processId,
          odometerKm: r.odometerKm,
          fuelLevelLines: r.fuelLevelLines,
          data,
          observations: r.observations,
          detail: deriveOperationalRecordDetail(r.formatType, r.observations, data),
          observationStatus: r.observationStatus,
          severityGrade: r.severityGrade,
          sourceFormatType: r.sourceFormatType,
          sourceRecordId: r.sourceRecordId,
          sourceZone: r.sourceZone,
          subsanacionAction: r.subsanacionAction,
          subsanatedBy: r.subsanatedBy,
          subsanatedByEmail: subsanatedActor.correo,
          subsanatedByName: subsanatedActor.nombre,
          subsanatedAt: r.subsanatedAt,
          performedBy: r.performedBy,
          performedByEmail: performedActor.correo,
          performedByName: performedActor.nombre,
          performedAt: r.performedAt,
          createdAt: r.createdAt,
          documentUrl,
        };
      }),
    );

    return {
      items: mappedItems,
      total,
    };
  }
}
