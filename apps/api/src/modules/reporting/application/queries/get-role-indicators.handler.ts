import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { toLimaDateString } from '../../../../common/time/lima-time';
import { validateDateRange } from './reporting.utils';
import { GetRoleIndicatorsQuery } from './get-role-indicators.query';
import {
  PendingPaymentItem,
  PendingPaymentsSummary,
  RoleIndicatorsAdministrative,
  RoleIndicatorsCustomerService,
  RoleIndicatorsOperational,
  RoleIndicatorsResponse,
} from '../../presentation/http/dto/role-indicators.response';
import {
  buildCompletenessItems,
  buildRequirements,
  calculateDepositSettlement,
  summarizeCompleteness,
  toNumberOrNull,
} from '../../../rentals/domain/rental-file-rules';
import { resolveNationality } from '../../../rentals/domain/required-documents';
import {
  REQUIRED_DELIVERY_PHOTOS,
  REQUIRED_DELIVERY_VIDEOS,
} from '../../../rentals/application/commands/complete-delivery.handler';
import {
  REQUIRED_RETURN_PHOTOS,
  REQUIRED_RETURN_VIDEOS,
} from '../../../returns/domain/return-evidence-requirements';
import {
  isNonChecklistEvidenceZone,
  RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE,
} from '../../../rentals/domain/alcohol-test-result';

function computeAgeSummary(items: { createdAt: Date }[], now: Date): PendingPaymentItem {
  if (items.length === 0) {
    return { count: 0, averageAgeDays: 0, oldestAgeDays: 0 };
  }
  const ages = items.map((i) => Math.max(0, (now.getTime() - i.createdAt.getTime()) / (1000 * 3600 * 24)));
  const count = items.length;
  const oldestAgeDays = Number(Math.max(...ages).toFixed(1));
  const averageAgeDays = Number((ages.reduce((a, b) => a + b, 0) / count).toFixed(1));
  return { count, averageAgeDays, oldestAgeDays };
}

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

    const cat = query.roleCategory ?? 'ALL';
    const computeCustomerService = cat === 'ALL' || cat === 'CUSTOMER_SERVICE';
    const computeAdministrative = cat === 'ALL' || cat === 'ADMINISTRATIVE';
    const computeOperational = cat === 'ALL' || cat === 'OPERATIONAL';

    let customerService: RoleIndicatorsCustomerService | undefined = undefined;
    let administrative: RoleIndicatorsAdministrative | undefined = undefined;
    let operational: RoleIndicatorsOperational | undefined = undefined;

    // 1. ATENCIÓN AL CLIENTE: consultas atendidas, consultas convertidas, consultas abiertas sin seguimiento
    if (computeCustomerService) {
      const inquiries = await this.prisma.inquiry.findMany({
        where: {
          operatingCompanyId,
          ...branchFilter,
          ...(effectiveTargetUserId ? { createdBy: effectiveTargetUserId } : {}),
          createdAt: { gte: query.dateFrom, lte: query.dateTo },
        },
        include: {
          interactions: { select: { id: true } },
          reservations: { select: { id: true } },
          rentals: { select: { id: true } },
        },
      });

      const inquiriesAttended = inquiries.length;
      let convertedInquiries = 0;
      let unfollowedOpenInquiries = 0;

      for (const inq of inquiries) {
        const isConverted =
          inq.reservations.length > 0 ||
          inq.rentals.length > 0 ||
          inq.status === 'CONVERTIDA';
        if (isConverted) {
          convertedInquiries++;
        }

        const isOpen = inq.status === 'REGISTRADA' || inq.status === 'COTIZADA';
        if (isOpen && inq.interactions.length === 0) {
          unfollowedOpenInquiries++;
        }
      }

      const conversionRate =
        inquiriesAttended > 0
          ? Number((convertedInquiries / inquiriesAttended).toFixed(4))
          : 0;

      customerService = {
        inquiriesAttended,
        convertedInquiries,
        unfollowedOpenInquiries,
        conversionRate,
      };
    }

    // 2. ADMINISTRATIVO: alquileres formalizados, expedientes completos al cierre, devoluciones 24h, pagos pendientes con antigüedad
    if (computeAdministrative) {
      const [
        formalizedRentals,
        closedRentals,
        returns,
        unvalidatedRes,
        unsettledDeps,
        pendingRefunds,
      ] = await Promise.all([
        // 2.1 Alquileres formalizados en el período
        this.prisma.rentalContract.count({
          where: {
            rental: {
              operatingCompanyId,
              ...branchFilter,
            },
            status: 'SIGNED',
            signedAt: { gte: query.dateFrom, lte: query.dateTo },
            ...(effectiveTargetUserId ? { formalizedBy: effectiveTargetUserId } : {}),
          },
        }),
        // 2.2 Alquileres CLOSED para evaluación de expediente completo al 100%
        this.prisma.rental.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            status: 'CLOSED',
            ...(effectiveTargetUserId ? { updatedBy: effectiveTargetUserId } : {}),
            OR: [
              { rentalReturn: { closedAt: { gte: query.dateFrom, lte: query.dateTo } } },
              { updatedAt: { gte: query.dateFrom, lte: query.dateTo } },
            ],
          },
          include: {
            contract: true,
            deposit: true,
            rentalReturn: {
              include: {
                evidences: true,
              },
            },
            evidence: true,
            documents: true,
            customer: {
              select: {
                nationality: true,
                documentType: true,
                countryEntryDate: true,
              },
            },
            reservation: {
              select: {
                paymentVoucherDocumentId: true,
                documents: { select: { id: true, objectUrl: true } },
              },
            },
            incidents: { select: { status: true } },
            notaryEvaluation: true,
          },
        }),
        // 2.3 Devoluciones cerradas dentro de 24h
        this.prisma.rentalReturn.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            closedAt: { gte: query.dateFrom, lte: query.dateTo },
            ...(effectiveTargetUserId ? { closedBy: effectiveTargetUserId } : {}),
          },
          select: {
            receivedAt: true,
            closedAt: true,
          },
        }),
        // 2.4 Pagos pendientes (siempre a nivel de equipo)
        this.prisma.reservation.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            paymentValidatedAt: null,
            status: 'DRAFT',
          },
          select: { createdAt: true },
        }),
        this.prisma.rentalDeposit.findMany({
          where: {
            rental: {
              operatingCompanyId,
              ...branchFilter,
              OR: [
                { status: { in: ['RETURN_IN_PROGRESS', 'CLOSED'] } },
                { rentalReturn: { receivedAt: { not: null } } },
              ],
            },
            status: 'HELD',
          },
          select: {
            createdAt: true,
            rental: { select: { rentalReturn: { select: { receivedAt: true } } } },
          },
        }),
        this.prisma.reservationResolution.findMany({
          where: {
            reservation: {
              operatingCompanyId,
              ...branchFilter,
            },
            refundStatus: 'PENDING_TRANSFER',
          },
          select: { flaggedAt: true },
        }),
      ]);

      // Evaluación de expedientes 100% completos reutilizando las reglas del expediente digital
      let closedFilesCompleteness100 = 0;
      const totalClosedRentals = closedRentals.length;

      for (const rental of closedRentals) {
        const ret = rental.rentalReturn;
        const deposit = rental.deposit;

        const depositSettlement = calculateDepositSettlement({
          deposit: deposit
            ? {
                originalAmount: deposit.originalAmount,
                reservationCreditAmount: deposit.reservationCreditAmount,
                paymentAmount: deposit.paymentAmount,
                status: deposit.status,
              }
            : null,
          finalSettlementAmount: ret?.finalSettlementAmount,
        });
        const depositSettled = depositSettlement.isSettled;
        const depositRequired = rental.contract?.depositRequired !== false;

        const urlByDocumentType = new Map<string, string>();
        for (const doc of rental.documents) {
          if (!urlByDocumentType.has(doc.documentType)) {
            urlByDocumentType.set(doc.documentType, doc.objectUrl);
          }
        }

        const rawDepositVoucherUrl = deposit?.paymentVoucherDocumentId
          ? (rental.documents.find((d) => d.id === deposit.paymentVoucherDocumentId)?.objectUrl ?? null)
          : null;
        const rawReservationVoucherUrl = rental.reservation?.paymentVoucherDocumentId
          ? (rental.reservation.documents.find((d) => d.id === rental.reservation!.paymentVoucherDocumentId)?.objectUrl ?? null)
          : null;

        const nationality = resolveNationality(
          rental.customer?.nationality as any,
          rental.customer?.documentType,
        );
        const requirements = buildRequirements({
          nationality,
          hasEntryDate: Boolean(rental.customer?.countryEntryDate),
          urlByDocumentType,
        });

        const checklistEvidence = rental.evidence.filter(
          (e) => !isNonChecklistEvidenceZone(e.zone),
        );
        const deliveryCounts = {
          photos: checklistEvidence.filter((e) => e.type === 'PHOTO').length,
          videos: checklistEvidence.filter((e) => e.type === 'VIDEO').length,
        };

        const returnChecklist = (ret?.evidences ?? []).filter(
          (e) => !(e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE),
        );
        const returnCounts = {
          photos: returnChecklist.filter((e) => e.type === 'PHOTO').length,
          videos: returnChecklist.filter((e) => e.type === 'VIDEO').length,
        };

        const openIncidentsCount = rental.incidents.filter(
          (i) => i.status === 'ABIERTA',
        ).length;

        const summary = summarizeCompleteness(
          buildCompletenessItems({
            rentalStatus: rental.status,
            requirements,
            alcoholTestResult: rental.alcoholTestResult,
            notaryResult: rental.notaryEvaluation?.result ?? null,
            biometricVerified: rental.notaryEvaluation?.biometricVerified ?? false,
            contractSigned: rental.contract?.status === 'SIGNED',
            fromReservation: Boolean(rental.reservationId),
            reservationVoucherPresent: Boolean(rawReservationVoucherUrl),
            depositRequired,
            deposit: deposit
              ? {
                  exists: true,
                  paymentAmount: toNumberOrNull(deposit.paymentAmount),
                  voucherPresent: Boolean(rawDepositVoucherUrl),
                  settled: depositSettled,
                  returnActPresent: urlByDocumentType.has('DEPOSIT_RETURN_ACT'),
                  returnVoucherPresent: urlByDocumentType.has('DEPOSIT_RETURN_VOUCHER'),
                }
              : null,
            delivery: deliveryCounts,
            deliveryRequired: {
              photos: REQUIRED_DELIVERY_PHOTOS,
              videos: REQUIRED_DELIVERY_VIDEOS,
            },
            returnInfo: ret
              ? {
                  ...returnCounts,
                  inspected: ret.inspectedAt !== null,
                  closed: ret.status === 'CERRADA',
                }
              : null,
            returnRequired: {
              photos: REQUIRED_RETURN_PHOTOS,
              videos: REQUIRED_RETURN_VIDEOS,
            },
            openIncidentsCount,
          }),
        );

        if (summary.percentage === 1) {
          closedFilesCompleteness100++;
        }
      }

      const closedFilesCompletenessRate =
        totalClosedRentals > 0
          ? Number((closedFilesCompleteness100 / totalClosedRentals).toFixed(4))
          : 0;

      // Evaluación de devoluciones cerradas en 24h
      let returnsClosedWithin24h = 0;
      let returnsEvaluated = 0;
      let returnsWithoutReferenceDate = 0;

      for (const ret of returns) {
        if (!ret.receivedAt || !ret.closedAt) {
          returnsWithoutReferenceDate++;
        } else {
          returnsEvaluated++;
          const diffHours =
            (ret.closedAt.getTime() - ret.receivedAt.getTime()) / (1000 * 3600);
          if (diffHours >= 0 && diffHours <= 24) {
            returnsClosedWithin24h++;
          }
        }
      }

      const returnsClosedWithin24hRate =
        returnsEvaluated > 0
          ? Number((returnsClosedWithin24h / returnsEvaluated).toFixed(4))
          : 0;

      // Pagos pendientes a nivel de equipo
      const now = new Date();
      const pendingPayments: PendingPaymentsSummary = {
        unvalidatedReservations: computeAgeSummary(unvalidatedRes, now),
        unsettledDeposits: computeAgeSummary(
          unsettledDeps.map((d) => ({
            createdAt: d.rental?.rentalReturn?.receivedAt ?? d.createdAt,
          })),
          now,
        ),
        pendingSaleRefunds: computeAgeSummary(
          pendingRefunds.map((r) => ({ createdAt: r.flaggedAt })),
          now,
        ),
      };

      administrative = {
        formalizedRentals,
        closedFilesCompleteness100,
        totalClosedRentals,
        closedFilesCompletenessRate,
        returnsClosedWithin24h,
        returnsEvaluated,
        returnsWithoutReferenceDate,
        returnsClosedWithin24hRate,
        pendingPayments,
      };
    }

    // 3. OPERATIVO: incidencias abiertas (ABIERTA y VIA_LEGAL), tiempo de cierre de incidencias y tiempo de cierre de observaciones
    if (computeOperational) {
      const [openIncidents, resolvedIncidents, subsanatedObservations] = await Promise.all([
        this.prisma.incident.count({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...(effectiveTargetUserId ? { responsibleUserId: effectiveTargetUserId } : {}),
            status: { in: ['ABIERTA', 'VIA_LEGAL'] },
          },
        }),
        this.prisma.incident.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            ...(effectiveTargetUserId ? { responsibleUserId: effectiveTargetUserId } : {}),
            resolvedAt: { gte: query.dateFrom, lte: query.dateTo },
          },
          select: {
            reportedAt: true,
            resolvedAt: true,
          },
        }),
        this.prisma.vehicleOperationalRecord.findMany({
          where: {
            operatingCompanyId,
            ...branchFilter,
            formatType: 'FORMATO_05_RIO',
            observationStatus: 'SUBSANADA',
            subsanatedAt: { gte: query.dateFrom, lte: query.dateTo },
            ...(effectiveTargetUserId ? { subsanatedBy: effectiveTargetUserId } : {}),
          },
          select: {
            performedAt: true,
            subsanatedAt: true,
          },
        }),
      ]);

      let averageIncidentResolutionHours: number | null = null;
      if (resolvedIncidents.length > 0) {
        const totalHours = resolvedIncidents.reduce((sum, inc) => {
          const diff = Math.max(
            0,
            (inc.resolvedAt!.getTime() - inc.reportedAt.getTime()) / (1000 * 3600),
          );
          return sum + diff;
        }, 0);
        averageIncidentResolutionHours = Number(
          (totalHours / resolvedIncidents.length).toFixed(1),
        );
      }

      let averageObservationClosureHours: number | null = null;
      if (subsanatedObservations.length > 0) {
        const totalHours = subsanatedObservations.reduce((sum, obs) => {
          const diff = Math.max(
            0,
            (obs.subsanatedAt!.getTime() - obs.performedAt.getTime()) / (1000 * 3600),
          );
          return sum + diff;
        }, 0);
        averageObservationClosureHours = Number(
          (totalHours / subsanatedObservations.length).toFixed(1),
        );
      }

      operational = {
        openIncidents,
        averageIncidentResolutionHours,
        averageObservationClosureHours,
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
