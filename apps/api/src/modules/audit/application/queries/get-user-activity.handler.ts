import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../services/user-actor-name-resolver.service';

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
  userEmail: string | null;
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

    // 1. Obtener los usuarios paginados agrupando por userId en base de datos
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

    const offset = query.offset ?? 0;
    const limit = query.limit ?? 50;

    let pagedUserIds: string[];
    let totalUsers: number;

    if (query.userId) {
      pagedUserIds = [query.userId];
      totalUsers = 1;
    } else {
      const distinctUsers = await this.prisma.userSession.groupBy({
        by: ['userId'],
        where: whereSession,
        _count: { id: true },
        orderBy: { _max: { startedAt: 'desc' } },
      });

      totalUsers = distinctUsers.length;
      pagedUserIds = distinctUsers.slice(offset, offset + limit).map((u) => u.userId);
    }

    if (pagedUserIds.length === 0) {
      return { totalUsers, items: [] };
    }

    // 2. Traer sesiones SOLO para los usuarios paginados
    const sessions = await this.prisma.userSession.findMany({
      where: {
        ...whereSession,
        userId: { in: pagedUserIds },
      },
      orderBy: { startedAt: 'desc' },
    });

    const sessionsByUser = new Map<string, typeof sessions>();
    for (const session of sessions) {
      const list = sessionsByUser.get(session.userId) || [];
      list.push(session);
      sessionsByUser.set(session.userId, list);
    }

    // 3. Resolver correo y nombre legible para la página
    const actorsMap =
      typeof this.nameResolver.resolveActors === 'function'
        ? await this.nameResolver.resolveActors(pagedUserIds, query.companyId)
        : new Map(
            Array.from((await this.nameResolver.resolveNames(pagedUserIds, query.companyId)).entries()).map(
              ([uid, nombre]) => [uid, { correo: nombre.includes('@') ? nombre : null, nombre }],
            ),
          );

    // 4. Consultas agrupadas para toda la página en lugar de N consultas por usuario
    const [allInquiries, allReservations, allRentals, allReturns] = await Promise.all([
      this.prisma.inquiry.findMany({
        where: {
          createdBy: { in: pagedUserIds },
          operatingCompanyId: query.companyId,
        },
        select: {
          id: true,
          createdBy: true,
          createdAt: true,
          quickCompletedAt: true,
          quotations: { select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.reservation.findMany({
        where: {
          createdBy: { in: pagedUserIds },
          operatingCompanyId: query.companyId,
        },
        select: { id: true, createdBy: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.rental.findMany({
        where: {
          createdBy: { in: pagedUserIds },
          operatingCompanyId: query.companyId,
        },
        select: { id: true, createdBy: true, createdAt: true, status: true, updatedAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.rentalReturn.findMany({
        where: {
          createdBy: { in: pagedUserIds },
          operatingCompanyId: query.companyId,
        },
        select: { id: true, createdBy: true, createdAt: true, status: true, closedAt: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Indexar por usuario
    const inquiriesByUser = new Map<string, typeof allInquiries>();
    for (const inq of allInquiries) {
      const list = inquiriesByUser.get(inq.createdBy) || [];
      list.push(inq);
      inquiriesByUser.set(inq.createdBy, list);
    }

    const reservationsByUser = new Map<string, typeof allReservations>();
    for (const res of allReservations) {
      const list = reservationsByUser.get(res.createdBy) || [];
      list.push(res);
      reservationsByUser.set(res.createdBy, list);
    }

    const rentalsByUser = new Map<string, typeof allRentals>();
    for (const rent of allRentals) {
      const list = rentalsByUser.get(rent.createdBy) || [];
      list.push(rent);
      rentalsByUser.set(rent.createdBy, list);
    }

    const returnsByUser = new Map<string, typeof allReturns>();
    for (const ret of allReturns) {
      const list = returnsByUser.get(ret.createdBy) || [];
      list.push(ret);
      returnsByUser.set(ret.createdBy, list);
    }

    // 5. Construir items de la página
    const items: UserActivityItemDto[] = [];

    for (const uid of pagedUserIds) {
      const uSessions = sessionsByUser.get(uid) || [];
      const firstSession = uSessions[0];
      const lastLoginAt = firstSession ? firstSession.startedAt.toISOString() : null;
      const lastActivityAt = firstSession ? firstSession.lastActivityAt.toISOString() : null;

      const sessionsMapped: UserActivitySessionDto[] = uSessions.slice(0, 20).map((s) => ({
        id: s.id,
        startedAt: s.startedAt.toISOString(),
        estimatedEndedAt: (s.endedAt ?? s.lastActivityAt ?? new Date(s.startedAt.getTime() + 30 * 60000)).toISOString(),
        branchId: s.branchId,
        companyId: s.operatingCompanyId,
      }));

      const userInquiries = inquiriesByUser.get(uid) || [];
      const userReservations = reservationsByUser.get(uid) || [];
      const userRentals = rentalsByUser.get(uid) || [];
      const userReturns = returnsByUser.get(uid) || [];

      const lastInq = userInquiries[0];
      const lastRes = userReservations[0];
      const lastRent = userRentals[0];
      const lastRet = userReturns[0];

      const lastRecords: UserLastRecordsDto = {
        inquiry: lastInq ? { id: lastInq.id, occurredAt: lastInq.createdAt.toISOString() } : null,
        reservation: lastRes ? { id: lastRes.id, occurredAt: lastRes.createdAt.toISOString() } : null,
        rental: lastRent ? { id: lastRent.id, occurredAt: lastRent.createdAt.toISOString() } : null,
        return: lastRet ? { id: lastRet.id, occurredAt: lastRet.createdAt.toISOString() } : null,
      };

      // Tiempos promedio de proceso
      const inqFiltered = fromDate || toDate
        ? userInquiries.filter((i) => (!fromDate || i.createdAt >= fromDate) && (!toDate || i.createdAt <= toDate))
        : userInquiries;

      let inquiryDurationsSum = 0;
      let inquiryCompletedCount = 0;
      for (const i of inqFiltered.slice(0, 50)) {
        const completed = i.quotations[0]?.createdAt ?? i.quickCompletedAt;
        if (completed) {
          inquiryDurationsSum += (completed.getTime() - i.createdAt.getTime()) / 60000;
          inquiryCompletedCount++;
        }
      }

      const rentFiltered = (fromDate || toDate
        ? userRentals.filter((r) => (!fromDate || r.createdAt >= fromDate) && (!toDate || r.createdAt <= toDate))
        : userRentals
      ).filter((r) => r.status === 'ACTIVE');

      let rentalDurationsSum = 0;
      for (const r of rentFiltered.slice(0, 50)) {
        rentalDurationsSum += (r.updatedAt.getTime() - r.createdAt.getTime()) / 60000;
      }

      const retFiltered = (fromDate || toDate
        ? userReturns.filter((r) => (!fromDate || r.createdAt >= fromDate) && (!toDate || r.createdAt <= toDate))
        : userReturns
      ).filter((r) => r.status === 'CERRADA');

      let returnDurationsSum = 0;
      let returnClosedCount = 0;
      for (const r of retFiltered.slice(0, 50)) {
        if (r.closedAt) {
          returnDurationsSum += (r.closedAt.getTime() - r.createdAt.getTime()) / 60000;
          returnClosedCount++;
        }
      }

      const processAverages: UserProcessAveragesDto = {
        inquiryDurationMinutes: inquiryCompletedCount > 0 ? Math.round(inquiryDurationsSum / inquiryCompletedCount) : null,
        rentalDurationMinutes: rentFiltered.length > 0 ? Math.round(rentalDurationsSum / rentFiltered.length) : null,
        returnDurationMinutes: returnClosedCount > 0 ? Math.round(returnDurationsSum / returnClosedCount) : null,
      };

      const resolvedActor = actorsMap.get(uid);
      items.push({
        userId: uid,
        userEmail: resolvedActor?.correo ?? null,
        userName: resolvedActor?.nombre ?? UNKNOWN_ACTOR_LABEL,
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
