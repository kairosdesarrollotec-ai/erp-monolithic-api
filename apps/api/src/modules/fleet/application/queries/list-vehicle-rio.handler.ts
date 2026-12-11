import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { isDateOnlyString, limaDateEndToUtc, parseBusinessInstant } from '../../../../common/time/lima-time';
import {
  resolveActorFields,
  type ResolvedActor,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { FleetAccessService } from '../services/fleet-access.service';
import { VehiclePhotoStoragePort } from '../ports/vehicle-photo-storage.port';
import { deriveOperationalRecordDetail } from '../../domain/vehicle-operational-record-detail';
import {
  VEHICLE_RIO_DEFAULT_LIMIT,
  VEHICLE_RIO_MAX_LIMIT,
} from '../../presentation/http/dto/list-vehicle-rio-query.dto';

export interface ListVehicleRioQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  vehicleId: string;
  processType?: string;
  processId?: string;
  from?: string;
  to?: string;
  severityGrade?: string;
  observationStatus?: string;
  limit?: number;
  cursorPerformedAt?: string;
  cursorId?: string;
}

export interface VehicleRioItem {
  id: string;
  vehicleId: string;
  formatType: string;
  processType: string | null;
  processId: string | null;
  sourceFormatType: string | null;
  sourceRecordId: string | null;
  sourceZone: string | null;
  sourceItem: string | null;
  observations: string | null;
  detail: string | null;
  observationStatus: string | null;
  severityGrade: string | null;
  subsanacionAction: string | null;
  subsanatedBy: string | null;
  subsanatedByEmail?: string | null;
  subsanatedByName: string | null;
  subsanatedAt: string | null;
  performedBy: string;
  performedByEmail?: string | null;
  performedByName?: string | null;
  performedAt: string;
  createdAt: string;
  documentUrl: string | null;
}

export interface ListVehicleRioResult {
  items: VehicleRioItem[];
  hasMore: boolean;
  nextCursorPerformedAt: string | null;
  nextCursorId: string | null;
}

/**
 * Cierre Ola 2 (1-dic-2026, T6): Consulta paginada por cursor de registros RIO (FORMATO_05_RIO)
 * por vehículo con filtros de proceso (processType, processId), fechas (from, to),
 * severidad (severityGrade) y estado de observación (observationStatus).
 */
@Injectable()
export class ListVehicleRioHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    @Optional() private readonly photoStorage?: VehiclePhotoStoragePort,
    @Optional() private readonly actorNameResolver?: UserActorNameResolverService,
  ) {}

  async execute(query: ListVehicleRioQuery): Promise<ListVehicleRioResult> {
    if ((query.cursorPerformedAt && !query.cursorId) || (!query.cursorPerformedAt && query.cursorId)) {
      throw new BadRequestException({
        code: 'INVALID_CURSOR',
        detail: 'cursorPerformedAt y cursorId deben enviarse juntos para paginación por cursor.',
      });
    }

    let fromDate: Date | undefined;
    let toDate: Date | undefined;
    if (query.from) {
      try {
        fromDate = parseBusinessInstant(query.from);
      } catch {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          detail: 'El parámetro from debe ser una fecha ISO 8601 válida.',
        });
      }
      if (Number.isNaN(fromDate.getTime())) {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          detail: 'El parámetro from debe ser una fecha ISO 8601 válida.',
        });
      }
    }
    if (query.to) {
      try {
        toDate = isDateOnlyString(query.to) ? limaDateEndToUtc(query.to) : parseBusinessInstant(query.to);
      } catch {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          detail: 'El parámetro to debe ser una fecha ISO 8601 válida.',
        });
      }
      if (Number.isNaN(toDate.getTime())) {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          detail: 'El parámetro to debe ser una fecha ISO 8601 válida.',
        });
      }
    }
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        detail: 'El parámetro from no puede ser posterior a to.',
      });
    }

    let cursorPerformedAtDate: Date | undefined;
    if (query.cursorPerformedAt) {
      cursorPerformedAtDate = new Date(query.cursorPerformedAt);
      if (Number.isNaN(cursorPerformedAtDate.getTime())) {
        throw new BadRequestException({
          code: 'INVALID_CURSOR',
          detail: 'cursorPerformedAt debe ser una fecha ISO 8601 válida.',
        });
      }
    }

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

    const limit = Math.min(Math.max(query.limit ?? VEHICLE_RIO_DEFAULT_LIMIT, 1), VEHICLE_RIO_MAX_LIMIT);

    const where: Prisma.VehicleOperationalRecordWhereInput = {
      vehicleId: query.vehicleId,
      operatingCompanyId: scope.operatingCompanyId,
      formatType: 'FORMATO_05_RIO',
      ...(query.processType ? { processType: query.processType } : {}),
      ...(query.processId ? { processId: query.processId } : {}),
      ...(query.severityGrade ? { severityGrade: query.severityGrade } : {}),
      ...(query.observationStatus ? { observationStatus: query.observationStatus } : {}),
      ...(fromDate || toDate
        ? {
            performedAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
      ...(cursorPerformedAtDate && query.cursorId
        ? {
            OR: [
              { performedAt: { lt: cursorPerformedAtDate } },
              { performedAt: cursorPerformedAtDate, id: { lt: query.cursorId } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.vehicleOperationalRecord.findMany({
      where,
      orderBy: [{ performedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.length > 0 ? page[page.length - 1] : null;

    const actorUids = page
      .flatMap((r) => [r.subsanatedBy, r.performedBy])
      .filter((u): u is string => Boolean(u));
    const actorsMap: Map<string, ResolvedActor> | undefined =
      this.actorNameResolver && actorUids.length > 0
        ? await this.actorNameResolver.resolveActors(actorUids, scope.operatingCompanyId)
        : undefined;

    const items: VehicleRioItem[] = await Promise.all(
      page.map(async (r) => {
        const data = (r.data ?? {}) as Record<string, unknown>;
        const rawUrl = (data.documentUrl ?? data.fileUrl ?? data.photoUrl ?? data.url ?? data.objectUrl) as string | undefined;
        let documentUrl: string | null = null;
        if (rawUrl && typeof rawUrl === 'string' && rawUrl.trim()) {
          documentUrl = this.photoStorage ? await this.photoStorage.generateSignedReadUrl(rawUrl) : rawUrl;
        }
        const sourceItem = typeof data.sourceItem === 'string' ? data.sourceItem : null;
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
          sourceFormatType: r.sourceFormatType,
          sourceRecordId: r.sourceRecordId,
          sourceZone: r.sourceZone,
          sourceItem,
          observations: r.observations,
          detail: deriveOperationalRecordDetail(r.formatType, r.observations, data),
          observationStatus: r.observationStatus,
          severityGrade: r.severityGrade,
          subsanacionAction: r.subsanacionAction,
          subsanatedBy: r.subsanatedBy,
          subsanatedByEmail: subsanatedActor.correo,
          subsanatedByName: subsanatedActor.nombre,
          subsanatedAt: r.subsanatedAt ? r.subsanatedAt.toISOString() : null,
          performedBy: r.performedBy,
          performedByEmail: performedActor.correo,
          performedByName: performedActor.nombre,
          performedAt: r.performedAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
          documentUrl,
        };
      }),
    );

    return {
      items,
      hasMore,
      nextCursorPerformedAt: hasMore && last ? last.performedAt.toISOString() : null,
      nextCursorId: hasMore && last ? last.id : null,
    };
  }
}
