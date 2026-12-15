import { Injectable } from '@nestjs/common';
import { DestinationRouteType } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';

export interface ListDestinationsQuery {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  province?: string;
  search?: string;
}

export interface DestinationCatalogItem {
  id: string;
  province: string;
  district: string;
  distanceKm: number | null;
  routeType: DestinationRouteType;
  allowAllVehicles: boolean;
  authorizedVehicleIds: string[];
  needsReview: boolean;
  reviewNote: string | null;
}

export interface ListDestinationsResult {
  items: DestinationCatalogItem[];
  provinces: string[];
}

function normalizeForSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

@Injectable()
export class ListDestinationsHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
  ) {}

  async execute(query: ListDestinationsQuery): Promise<ListDestinationsResult> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });
    await this.matrixAuth.assertAllowed(
      context.organizationId,
      context.roleId,
      'INQUIRY',
      'READ',
      { companyId: context.companyId, branchId: context.branchId },
    );

    const rows = await this.prisma.destination.findMany({
      where: { active: true },
      include: {
        authorizedVehicles: {
          where: { vehicle: { operatingCompanyId: context.companyId } },
          select: { vehicleId: true },
        },
      },
      orderBy: [{ province: 'asc' }, { district: 'asc' }],
    });

    const provincesSet = new Set<string>();
    for (const r of rows) provincesSet.add(r.province);

    const provinceFilter = query.province ? normalizeForSearch(query.province) : '';
    const searchFilter = query.search ? normalizeForSearch(query.search) : '';

    const items: DestinationCatalogItem[] = rows
      .filter((r) => {
        if (provinceFilter && normalizeForSearch(r.province) !== provinceFilter) return false;
        if (searchFilter) {
          const hay = `${normalizeForSearch(r.province)} ${normalizeForSearch(r.district)}`;
          if (!hay.includes(searchFilter)) return false;
        }
        return true;
      })
      .map((r) => ({
        id: r.id,
        province: r.province,
        district: r.district,
        distanceKm: r.distanceKm,
        routeType: r.routeType,
        allowAllVehicles: r.allowAllVehicles,
        authorizedVehicleIds: r.authorizedVehicles.map((av) => av.vehicleId),
        needsReview: r.needsReview,
        reviewNote: r.reviewNote,
      }));

    return {
      items,
      provinces: Array.from(provincesSet).sort((a, b) => a.localeCompare(b, 'es')),
    };
  }
}
