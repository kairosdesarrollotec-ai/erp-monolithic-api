import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { GetRoleIndicatorsQuery } from './get-role-indicators.query';
import { validateDateRange } from './reporting.utils';
import { toLimaDateString } from '../../../../common/time/lima-time';
import type {
  RoleIndicatorsAdministrative,
  RoleIndicatorsCustomerService,
  RoleIndicatorsOperational,
  RoleIndicatorsResponse,
} from '../../presentation/http/dto/role-indicators.response';

/**
 * Fase 2 Ítem D — Indicadores de desempeño por rol (Atención al cliente, Administrativo, Operativo).
 *
 * Permisos:
 * - REPORT.READ_TEAM_INDICATORS: Permite ver métricas agregadas de sede/empresa o de cualquier usuario.
 * - REPORT.READ_OWN_INDICATORS: Permite ver únicamente las métricas individuales propias (targetUserId forzado al actor).
 * Falla cerrado si el actor no tiene ninguno de los dos permisos.
 * Rango máximo 90 días (BR-REP-005).
 */
@Injectable()
export class GetRoleIndicatorsHandler {
  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly prisma: PrismaService,
  ) {}

  async execute(query: GetRoleIndicatorsQuery): Promise<RoleIndicatorsResponse> {
    validateDateRange(query.dateFrom, query.dateTo);

    const ctx = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    const scope = { companyId: ctx.companyId, branchId: ctx.branchId };
    const canTeam = await this.matrixAuth.isAllowed(
      ctx.organizationId,
      ctx.roleId,
      'REPORT',
      'READ_TEAM_INDICATORS',
      scope,
    );
    const canOwn = await this.matrixAuth.isAllowed(
      ctx.organizationId,
      ctx.roleId,
      'REPORT',
      'READ_OWN_INDICATORS',
      scope,
    );

    if (!canTeam && !canOwn) {
      throw new ForbiddenException({
        code: 'ROLE_NOT_ALLOWED',
        detail: 'Permiso REPORT.READ_OWN_INDICATORS o REPORT.READ_TEAM_INDICATORS requerido',
      });
    }

    let resolvedScope: 'OWN' | 'TEAM';
    let effectiveTargetUserId: string | undefined;

    if (canTeam) {
      if (query.targetUserId) {
        resolvedScope = 'OWN';
        effectiveTargetUserId = query.targetUserId;
      } else {
        resolvedScope = 'TEAM';
        effectiveTargetUserId = undefined;
      }
    } else {
      // Solo tiene READ_OWN_INDICATORS
      if (query.targetUserId && query.targetUserId !== query.firebaseUid) {
        throw new ForbiddenException({
          code: 'ROLE_NOT_ALLOWED',
          detail: 'No autorizado para ver indicadores de otros usuarios',
        });
      }
      resolvedScope = 'OWN';
      effectiveTargetUserId = query.firebaseUid;
    }

    const operatingCompanyId = ctx.companyId;
    const branchFilter = query.branchId ? { branchId: query.branchId } : {};
    const userFilter = effectiveTargetUserId ? { createdBy: effectiveTargetUserId } : {};

    const cat = query.roleCategory ?? 'ALL';
    const computeCustomerService = cat === 'ALL' || cat === 'CUSTOMER_SERVICE';
    const computeAdministrative = cat === 'ALL' || cat === 'ADMINISTRATIVE';
    const computeOperational = cat === 'ALL' || cat === 'OPERATIONAL';

    let customerService: RoleIndicatorsCustomerService | undefined = undefined;
    let administrative: RoleIndicatorsAdministrative | undefined = undefined;
    let operational: RoleIndicatorsOperational | undefined = undefined;

    // 1. ATENCIÓN AL CLIENTE: reservas creadas, cotizaciones convertidas, tiempo de respuesta a consultas
    if (computeCustomerService) {
      const [reservationsCreated, inquiries] = await Promise.all([
        this.prisma.reservation.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...userFilter,
            createdAt: { gte: query.dateFrom, lte: query.dateTo },
          },
        }),
        this.prisma.inquiry.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...userFilter,
            createdAt: { gte: query.dateFrom, lte: query.dateTo },
          },
          include: {
            quotations: { select: { createdAt: true } },
            reservations: { select: { id: true } },
            rentals: { select: { id: true } },
            interactions: { select: { occurredAt: true } },
          },
        }),
      ]);

      const totalInquiries = inquiries.length;
      let convertedInquiries = 0;
      const responseTimes: number[] = [];

      for (const inq of inquiries) {
        const isConverted =
          inq.reservations.length > 0 ||
          inq.rentals.length > 0 ||
          inq.status === 'CONVERTIDA';
        if (isConverted) convertedInquiries++;

        const times: number[] = [
          ...inq.quotations.map((q) => q.createdAt.getTime()),
          ...inq.interactions.map((i) => i.occurredAt.getTime()),
        ];
        if (times.length > 0) {
          const earliest = Math.min(...times);
          const diffMinutes = Math.max(
            0,
            Math.round((earliest - inq.createdAt.getTime()) / 60000),
          );
          responseTimes.push(diffMinutes);
        }
      }

      const conversionRate =
        totalInquiries > 0 ? Number((convertedInquiries / totalInquiries).toFixed(4)) : 0;
      const averageResponseTimeMinutes =
        responseTimes.length > 0
          ? Number((responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length).toFixed(1))
          : null;

      customerService = {
        reservationsCreated,
        convertedInquiries,
        totalInquiries,
        conversionRate,
        averageResponseTimeMinutes,
      };
    }

    // 2. ADMINISTRATIVO: contratos formalizados, reembolsos aprobados en plazo, incidencias tramitadas
    if (computeAdministrative) {
      const [contractsFormalized, refunds, incidentsProcessed] = await Promise.all([
        this.prisma.rentalContract.count({
          where: {
            rental: {
              operatingCompanyId,
              ...branchFilter,
              ...(effectiveTargetUserId ? { updatedBy: effectiveTargetUserId } : {}),
            },
            status: 'SIGNED',
            signedAt: { gte: query.dateFrom, lte: query.dateTo },
          },
        }),
        this.prisma.rentalDeposit.findMany({
          where: {
            rental: {
              operatingCompanyId,
              ...branchFilter,
            },
            status: 'RETURNED',
            closedAt: { gte: query.dateFrom, lte: query.dateTo },
          },
          include: {
            rental: {
              select: {
                rentalReturn: {
                  select: {
                    receivedAt: true,
                    scheduledAt: true,
                    createdAt: true,
                  },
                },
              },
            },
          },
        }),
        this.prisma.incident.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...(effectiveTargetUserId ? { responsibleUserId: effectiveTargetUserId } : {}),
            resolvedAt: { gte: query.dateFrom, lte: query.dateTo },
          },
        }),
      ]);

      const totalRefundsProcessed = refunds.length;
      let refundsApprovedOnTime = 0;
      for (const ref of refunds) {
        const closedAt = ref.closedAt!;
        const ret = ref.rental?.rentalReturn;
        const refDate = ret?.receivedAt ?? ret?.scheduledAt ?? ret?.createdAt;
        if (!refDate) {
          refundsApprovedOnTime++;
        } else {
          const diffHours = (closedAt.getTime() - refDate.getTime()) / (1000 * 60 * 60);
          if (diffHours <= 24) {
            refundsApprovedOnTime++;
          }
        }
      }

      const onTimeRefundRate =
        totalRefundsProcessed > 0
          ? Number((refundsApprovedOnTime / totalRefundsProcessed).toFixed(4))
          : 0;

      administrative = {
        contractsFormalized,
        refundsApprovedOnTime,
        totalRefundsProcessed,
        onTimeRefundRate,
        incidentsProcessed,
      };
    }

    // 3. OPERATIVO: entregas a tiempo, devoluciones con checklist completo, incidencias reportadas
    if (computeOperational) {
      const [deliveries, returns, incidentsReported] = await Promise.all([
        this.prisma.rental.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...(effectiveTargetUserId ? { createdBy: effectiveTargetUserId } : {}),
            startAt: { gte: query.dateFrom, lte: query.dateTo },
          },
          include: {
            reservation: { select: { startAt: true } },
          },
        }),
        this.prisma.rentalReturn.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...(effectiveTargetUserId ? { updatedBy: effectiveTargetUserId } : {}),
            OR: [
              { closedAt: { gte: query.dateFrom, lte: query.dateTo } },
              { inspectedAt: { gte: query.dateFrom, lte: query.dateTo } },
            ],
          },
          select: {
            inspectedAt: true,
          },
        }),
        this.prisma.incident.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...(effectiveTargetUserId ? { createdBy: effectiveTargetUserId } : {}),
            reportedAt: { gte: query.dateFrom, lte: query.dateTo },
          },
        }),
      ]);

      const totalDeliveries = deliveries.length;
      let onTimeDeliveries = 0;
      for (const d of deliveries) {
        if (!d.reservation?.startAt) {
          onTimeDeliveries++;
        } else {
          const scheduled = d.reservation.startAt.getTime();
          const actual = d.startAt!.getTime();
          const diffMinutes = (actual - scheduled) / 60000;
          if (diffMinutes <= 30) {
            onTimeDeliveries++;
          }
        }
      }

      const onTimeDeliveryRate =
        totalDeliveries > 0 ? Number((onTimeDeliveries / totalDeliveries).toFixed(4)) : 0;

      const totalReturns = returns.length;
      const returnsWithCompleteChecklist = returns.filter((r) => r.inspectedAt !== null).length;
      const completeChecklistRate =
        totalReturns > 0 ? Number((returnsWithCompleteChecklist / totalReturns).toFixed(4)) : 0;

      operational = {
        onTimeDeliveries,
        totalDeliveries,
        onTimeDeliveryRate,
        returnsWithCompleteChecklist,
        totalReturns,
        completeChecklistRate,
        incidentsReported,
      };
    }

    return {
      companyId: ctx.companyId,
      branchId: query.branchId ?? null,
      dateFrom: toLimaDateString(query.dateFrom),
      dateTo: toLimaDateString(query.dateTo),
      scope: resolvedScope,
      targetUserId: effectiveTargetUserId ?? null,
      indicators: {
        ...(customerService ? { customerService } : {}),
        ...(administrative ? { administrative } : {}),
        ...(operational ? { operational } : {}),
      },
      generatedAt: new Date().toISOString(),
    };
  }
}
