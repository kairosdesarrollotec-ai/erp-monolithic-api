import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { GetRentalControlQuery } from './get-rental-control.query';
import type { RentalControlResponse, RentalControlItem } from '../../presentation/http/dto/rental-control.response';
import { resolveMonthRange } from './reporting.utils';
import { formatRentalCode } from '../../../rentals/domain/rental-code.helper';
import {
  computeRentalCosts,
  depositedAmountOf,
  rentalPlanName,
  roundMoney,
  isEvidenceComplete,
  toNumberOrNull,
} from '../../../rentals/domain/rental-file-rules';
import { rentalBillableDays } from '../../../rentals/domain/company-driver-charge';
import { RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE } from '../../../rentals/domain/alcohol-test-result';
import { REQUIRED_DELIVERY_PHOTOS, REQUIRED_DELIVERY_VIDEOS } from '../../../rentals/application/commands/complete-delivery.handler';
import { REQUIRED_RETURN_PHOTOS, REQUIRED_RETURN_VIDEOS } from '../../../returns/domain/return-evidence-requirements';

/**
 * EXP-02 / BR-EXP-006 / SC-EXP-002.01 - Control interno mensual de alquileres (`GET /reporting/rental-control?month=YYYY-MM`).
 * Requiere permiso REPORT.READ_OPERATIONAL.
 * Aislamiento multiempresa y cálculo del mes en America/Lima.
 * Sin N+1 y sin URLs firmadas por fila.
 */
@Injectable()
export class GetRentalControlHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
  ) {}

  async execute(query: GetRentalControlQuery): Promise<RentalControlResponse> {
    let branchId = query.branchId;
    if (!branchId) {
      const assignment = await this.prisma.userCompanyAssignment.findFirst({
        where: { firebaseUid: query.firebaseUid, companyId: query.companyId, active: true },
        select: { branchId: true },
      });
      branchId = assignment?.branchId ?? '';
    }

    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId,
    });

    await this.matrixAuth.assertAllowed(
      context.organizationId,
      context.roleId,
      'REPORT',
      'READ_OPERATIONAL',
      { companyId: context.companyId, branchId: context.branchId },
    );

    const { dateFrom, dateTo } = resolveMonthRange(query.month);

    const rentals = await this.prisma.rental.findMany({
      where: {
        operatingCompanyId: context.companyId,
        ...(query.branchId ? { branchId: query.branchId } : {}),
        startAt: {
          gte: dateFrom,
          lte: dateTo,
        },
      },
      include: {
        customer: true,
        vehicle: true,
        deposit: true,
        contract: true,
        rentalReturn: {
          include: {
            damages: true,
            evidences: true,
            depositReview: true,
          },
        },
        evidence: true,
        documents: true,
        reservation: {
          include: {
            documents: true,
          },
        },
      },
      orderBy: { startAt: 'asc' },
    });

    const items: RentalControlItem[] = rentals.map((r) => {
      const code = formatRentalCode(r.id);
      const startAtDate = r.startAt ?? r.createdAt;
      const scheduledEndDate = r.expectedEndAt ?? startAtDate;
      const daysCount = rentalBillableDays(startAtDate, scheduledEndDate);

      const costs = computeRentalCosts({
        planCode: r.planCode,
        vehicle: r.vehicle,
        startAt: startAtDate,
        expectedEndAt: scheduledEndDate,
        airportServiceAmount: null,
        lateFee: toNumberOrNull(r.rentalReturn?.lateChargeAmount),
        fuelPenalty: toNumberOrNull(r.rentalReturn?.fuelPenaltyAmount),
      });

      const depositAmount = r.deposit ? roundMoney(Number(r.deposit.originalAmount)) : 0;
      const depositedAmount = depositedAmountOf(r.deposit);

      const voucherUrls: string[] = [];
      if (r.deposit?.paymentVoucherDocumentId) {
        const doc = r.documents.find((d) => d.id === r.deposit!.paymentVoucherDocumentId);
        if (doc?.objectUrl) voucherUrls.push(doc.objectUrl);
      }
      if (r.reservation?.paymentVoucherDocumentId) {
        const rdoc = r.reservation.documents.find((d) => d.id === r.reservation!.paymentVoucherDocumentId);
        if (rdoc?.objectUrl) voucherUrls.push(rdoc.objectUrl);
      }

      const paymentMethod = r.deposit?.paymentMethod ?? r.reservation?.paymentMethod ?? 'No registrado';

      let receiptsValidated: boolean | null = null;
      if (r.rentalReturn?.depositReview) {
        receiptsValidated = r.rentalReturn.depositReview.receiptsValidated;
      } else if (r.reservation?.paymentValidatedAt || (r.deposit?.paymentAmount && voucherUrls.length > 0)) {
        receiptsValidated = true;
      } else if (r.deposit?.paymentAmount && voucherUrls.length === 0) {
        receiptsValidated = false;
      }

      const deliveryChecklist = r.evidence.filter(
        (e) => !(e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE),
      );
      const deliveryCounts = {
        photos: deliveryChecklist.filter((e) => e.type === 'PHOTO').length,
        videos: deliveryChecklist.filter((e) => e.type === 'VIDEO').length,
      };
      let evidenceComplete: boolean | null = isEvidenceComplete(deliveryCounts, {
        photos: REQUIRED_DELIVERY_PHOTOS,
        videos: REQUIRED_DELIVERY_VIDEOS,
      });

      if (r.rentalReturn) {
        const returnChecklist = (r.rentalReturn.evidences ?? []).filter(
          (e) => !(e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE),
        );
        const returnCounts = {
          photos: returnChecklist.filter((e) => e.type === 'PHOTO').length,
          videos: returnChecklist.filter((e) => e.type === 'VIDEO').length,
        };
        evidenceComplete =
          evidenceComplete &&
          isEvidenceComplete(returnCounts, {
            photos: REQUIRED_RETURN_PHOTOS,
            videos: REQUIRED_RETURN_VIDEOS,
          });
      }

      let damagesResolved: boolean | null = null;
      if (r.rentalReturn?.depositReview) {
        damagesResolved = r.rentalReturn.depositReview.damagesResolved;
      } else if (r.rentalReturn) {
        damagesResolved = r.rentalReturn.damages.length === 0 || r.rentalReturn.status === 'CERRADA';
      }

      const observations = r.rentalReturn?.notes ?? r.cancelNote ?? null;

      return {
        rentalId: r.id,
        code,
        vehicleId: r.vehicle.id,
        vehiclePlate: r.vehicle.plate,
        vehicleModel: `${r.vehicle.brand} ${r.vehicle.model}`.trim(),
        customerId: r.customer.id,
        customerName: r.customer.fullName,
        customerDocumentNumber: r.customer.documentNumber,
        customerContact: r.customer.phone ?? r.customer.email ?? 'No registrado',
        daysCount,
        startAt: startAtDate.toISOString(),
        endAt: scheduledEndDate.toISOString(),
        rentalAmount: costs.rentalTotal,
        depositAmount,
        depositedAmount,
        totalCost: costs.totalCost,
        paymentMethod,
        voucherUrls,
        planName: rentalPlanName(r.planCode),
        receiptsValidated,
        evidenceComplete,
        damagesResolved,
        observations,
      };
    });

    return {
      companyId: context.companyId,
      branchId: query.branchId ?? null,
      month: query.month,
      generatedAt: new Date().toISOString(),
      totalCount: items.length,
      items,
    };
  }
}
