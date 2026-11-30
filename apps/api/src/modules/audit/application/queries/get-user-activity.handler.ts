import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../services/user-actor-name-resolver.service';

export interface UserActivitySessionDto {
  id: string;
  startedAt: string;
  estimatedEndedAt: string;
  branchId: string;
  companyId: string;
}

export interface UserLastRecordsDto {
  inquiry?: { id: string; occurredAt: string } | null;
  reservation?: { id: string; occurredAt: string } | null;
  rental?: { id: string; occurredAt: string } | null;
  return?: { id: string; occurredAt: string } | null;
}

export interface UserProcessAveragesDto {
  inquiryDurationMinutes?: number | null;
  rentalDurationMinutes?: number | null;
  returnDurationMinutes?: number | null;
}

export interface UserActivityItemDto {
  userId: string;
  userName: string;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  sessionsCount: number;
  sessions: UserActivitySessionDto[];
  lastRecords: UserLastRecordsDto;
  processAverages: UserProcessAveragesDto;
}

export interface UserActivityResponse {
  totalUsers: number;
  items: UserActivityItemDto[];
}

export interface GetUserActivityQuery {
  organizationId: string;
  companyId: string;
  branchId?: string;
  roleId: string;
  firebaseUid: string;
  userId?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

@Injectable()
export class GetUserActivityHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly nameResolver: UserActorNameResolverService,
  ) {}

  async execute(query: GetUserActivityQuery): Promise<UserActivityResponse> {
    const scope = { companyId: query.companyId, branchId: query.branchId ?? '' };
    await this.matrixAuth.assertAllowed(query.organizationId, query.roleId, 'AUDIT', 'VIEW_ACTORS', scope);

    const fromDate = query.from ? new Date(query.from) : undefined;
    const toDate = query.to ? new Date(query.to) : undefined;

    // 1. Obtener sesiones según filtros
    const whereSession = {
      organizationId: query.organizationId,
      operatingCompanyId: query.companyId,
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(fromDate || toDate
        ? {
            startedAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
    };

    const allSessions = await this.prisma.userSession.findMany({
      where: whereSession,
      orderBy: { startedAt: 'desc' },
    });

    // 2. Agrupar sesiones por usuario
    const sessionsByUser = new Map<string, typeof allSessions>();
    for (const session of allSessions) {
      const list = sessionsByUser.get(session.userId) || [];
      list.push(session);
      sessionsByUser.set(session.userId, list);
    }

    // Si se especificó un usuario en particular que no tiene sesiones registradas aún, incluirlo
    if (query.userId && !sessionsByUser.has(query.userId)) {
      sessionsByUser.set(query.userId, []);
    }

    const userIds = Array.from(sessionsByUser.keys());
    const totalUsers = userIds.length;
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 50;
    const pagedUserIds = userIds.slice(offset, offset + limit);

    // 3. Resolver nombres legibles
    const namesMap = await this.nameResolver.resolveNames(pagedUserIds, query.companyId);

    // 4. Para cada usuario paginado, construir los datos de actividad, últimos registros y promedios
    const items: UserActivityItemDto[] = [];

    for (const uid of pagedUserIds) {
      const uSessions = sessionsByUser.get(uid) || [];
      const firstSession = uSessions[0]; // ordenado desc
      const lastLoginAt = firstSession ? firstSession.startedAt.toISOString() : null;
      const lastActivityAt = firstSession ? firstSession.lastActivityAt.toISOString() : null;

      const sessionsMapped: UserActivitySessionDto[] = uSessions.slice(0, 20).map((s) => ({
        id: s.id,
        startedAt: s.startedAt.toISOString(),
        estimatedEndedAt: (s.endedAt ?? s.lastActivityAt ?? new Date(s.startedAt.getTime() + 30 * 60000)).toISOString(),
        branchId: s.branchId,
        companyId: s.operatingCompanyId,
      }));

      // Últimos registros por entidad
      const [lastInq, lastRes, lastRent, lastRet] = await Promise.all([
        this.prisma.inquiry.findFirst({
          where: { createdBy: uid, operatingCompanyId: query.companyId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true },
        }),
        this.prisma.reservation.findFirst({
          where: { createdBy: uid, operatingCompanyId: query.companyId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true },
        }),
        this.prisma.rental.findFirst({
          where: { createdBy: uid, operatingCompanyId: query.companyId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true },
        }),
        this.prisma.rentalReturn.findFirst({
          where: { createdBy: uid, operatingCompanyId: query.companyId },
          orderBy: { createdAt: 'desc' },
          select: { id: true, createdAt: true },
        }),
      ]);

      const lastRecords: UserLastRecordsDto = {
        inquiry: lastInq ? { id: lastInq.id, occurredAt: lastInq.createdAt.toISOString() } : null,
        reservation: lastRes ? { id: lastRes.id, occurredAt: lastRes.createdAt.toISOString() } : null,
        rental: lastRent ? { id: lastRent.id, occurredAt: lastRent.createdAt.toISOString() } : null,
        return: lastRet ? { id: lastRet.id, occurredAt: lastRet.createdAt.toISOString() } : null,
      };

      // Tiempos promedio de proceso en el rango
      const dateRangeFilter = fromDate || toDate ? {
        createdAt: {
          ...(fromDate ? { gte: fromDate } : {}),
          ...(toDate ? { lte: toDate } : {}),
        },
      } : {};

      // Consultas creadas por el usuario: tiempo hasta cotización o cierre
      const inqs = await this.prisma.inquiry.findMany({
        where: { createdBy: uid, operatingCompanyId: query.companyId, ...dateRangeFilter },
        select: {
          createdAt: true,
          quickCompletedAt: true,
          quotations: { select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        },
        take: 50,
      });

      let inquiryDurationsSum = 0;
      let inquiryCompletedCount = 0;
      for (const i of inqs) {
        const completed = i.quotations[0]?.createdAt ?? i.quickCompletedAt;
        if (completed) {
          inquiryDurationsSum += (completed.getTime() - i.createdAt.getTime()) / 60000;
          inquiryCompletedCount++;
        }
      }

      // Alquileres creados por el usuario: tiempo hasta entrega (ACTIVE)
      const rents = await this.prisma.rental.findMany({
        where: { createdBy: uid, operatingCompanyId: query.companyId, status: 'ACTIVE', ...dateRangeFilter },
        select: { createdAt: true, updatedAt: true },
        take: 50,
      });

      let rentalDurationsSum = 0;
      for (const r of rents) {
        rentalDurationsSum += (r.updatedAt.getTime() - r.createdAt.getTime()) / 60000;
      }

      // Devoluciones creadas por el usuario: tiempo hasta cierre
      const rets = await this.prisma.rentalReturn.findMany({
        where: { createdBy: uid, operatingCompanyId: query.companyId, status: 'CERRADA', ...dateRangeFilter },
        select: { createdAt: true, closedAt: true },
        take: 50,
      });

      let returnDurationsSum = 0;
      let returnClosedCount = 0;
      for (const r of rets) {
        if (r.closedAt) {
          returnDurationsSum += (r.closedAt.getTime() - r.createdAt.getTime()) / 60000;
          returnClosedCount++;
        }
      }

      const processAverages: UserProcessAveragesDto = {
        inquiryDurationMinutes: inquiryCompletedCount > 0 ? Math.round(inquiryDurationsSum / inquiryCompletedCount) : null,
        rentalDurationMinutes: rents.length > 0 ? Math.round(rentalDurationsSum / rents.length) : null,
        returnDurationMinutes: returnClosedCount > 0 ? Math.round(returnDurationsSum / returnClosedCount) : null,
      };

      items.push({
        userId: uid,
        userName: namesMap.get(uid) || `Usuario ${uid.slice(0, 8)}`,
        lastLoginAt,
        lastActivityAt,
        sessionsCount: uSessions.length,
        sessions: sessionsMapped,
        lastRecords,
        processAverages,
      });
    }

    return {
      totalUsers,
      items,
    };
  }
}
