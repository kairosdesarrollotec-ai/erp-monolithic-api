import { Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { RentalRepositoryPort } from '../../../rentals/application/ports/rental-repository.port';
import { resolveDepositedAmount } from '../../../rentals/domain/rental-file-rules';
import { ReturnRecord, ReturnRepositoryPort, ReturnScope } from '../ports/return-repository.port';
import { ReturnOpenIncidentsPort } from '../ports/return-open-incidents.port';
import { ReturnFuelReadingsPort } from '../ports/return-fuel-readings.port';
import {
  AutomaticChecks,
  MANUAL_CHECK_KEYS,
  MANUAL_CHECK_LABELS,
  ManualAnswer,
  ManualDeductionType,
  allAutomaticChecksPassed,
  checksMissingDeduction,
  depositReviewDeadline,
  manualCheckStatus,
  missingManualAnswers,
  parseManualAnswers,
  remainingDepositReviewHours,
  summarizeDeposit,
  DEDUCTION_TYPE_BY_CHECK,
} from '../../domain/deposit-review';
import { REQUIRED_RETURN_PHOTOS, REQUIRED_RETURN_VIDEOS, RETURN_ALCOHOL_TEST_EVIDENCE_ZONE } from '../../domain/return-evidence-requirements';
import { ReturnNotFoundError } from '../../domain/return-errors';
import { buildFuelPenaltyBreakdown } from '../../domain/return-fuel-breakdown';
import { findOpenIncidents, openIncidentLabel, roundMoney } from '../../domain/return-rules';
import type {
  DepositManualDeductionItemResponse,
  DepositReviewResponse,
} from '../../presentation/http/dto/deposit-review.response';

export interface DepositReviewComputation {
  response: DepositReviewResponse;
  ret: ReturnRecord;
  automatic: AutomaticChecks;
  deductions: DepositManualDeductionItemResponse[];
  answers: ManualAnswer[];
  depositedAmount: number;
  depositRequired: boolean;
}

/**
 * Duodécima tanda - Bloque D. Calcula en el SERVIDOR el estado de la revisión previa de garantía (BR-DEV-GAR-003):
 * los puntos automáticos nunca se aceptan del cliente. Una sola fórmula de garantía depositada (`resolveDepositedAmount`)
 * y de reparto (`summarizeDeposit`), compartida con el expediente y con close-financial.
 */
@Injectable()
export class DepositReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly returns: ReturnRepositoryPort,
    private readonly rentals: RentalRepositoryPort,
    private readonly openIncidents: ReturnOpenIncidentsPort,
    @Optional() private readonly fuelReadings?: ReturnFuelReadingsPort,
  ) {}

  async compute(input: { returnId: string; scope: ReturnScope; now: Date; tx?: Prisma.TransactionClient }): Promise<DepositReviewComputation> {
    const { returnId, scope, now, tx } = input;
    const db = tx ?? this.prisma;
    const ret = await this.returns.findById(returnId, scope, tx);
    if (!ret) throw new ReturnNotFoundError(returnId);

    const rental = await this.rentals.findById(ret.rentalId, scope, tx);
    const deposit = rental?.deposit ?? null;
    // DEC-ALQ-COMPANY-DRIVER-004 / SC-DEV-GAR-002.04: con conductor de la empresa no hay garantía; sus puntos salen "no aplica".
    const depositRequired = rental?.contract?.depositRequired !== false;

    const [review, deductionRows, linkedIncidentIds] = await Promise.all([
      db.depositReview.findUnique({ where: { returnId } }),
      db.depositManualDeduction.findMany({
        where: { returnId, operatingCompanyId: scope.operatingCompanyId },
        orderBy: { registeredAt: 'asc' },
      }),
      this.openIncidents.findOpenIncidentIds(
        { rentalId: ret.rentalId, returnId, scope, statuses: ['ABIERTA', 'VIA_LEGAL'] },
        tx,
      ),
    ]);

    const deductions: DepositManualDeductionItemResponse[] = deductionRows.map((d) => ({
      id: d.id,
      returnId: d.returnId,
      type: d.type as ManualDeductionType,
      amount: roundMoney(Number(d.amount)),
      reason: d.reason,
      registeredAt: d.registeredAt.toISOString(),
      registeredBy: d.registeredBy,
    }));

    // --- Montos (BR-DEV-GAR-001/002/008) ---------------------------------------------------------------------------
    const depositedAmount =
      resolveDepositedAmount(
        deposit
          ? {
              originalAmount: Number(deposit.originalAmount),
              reservationCreditAmount: Number(deposit.reservationCreditAmount ?? 0),
              paymentAmount: deposit.payment?.amount,
              status: deposit.status,
            }
          : null,
      ) ?? 0;
    const contractDepositAmount = deposit ? roundMoney(Number(deposit.originalAmount)) : 0;

    let fuelAmount: number | null = ret.fuelPenaltyAmount ?? null;
    if (fuelAmount === null && this.fuelReadings) {
      try {
        const readings = await this.fuelReadings.findLines(
          { vehicleId: ret.vehicleId, rentalId: ret.rentalId, returnId, scope },
          tx,
        );
        const breakdown = buildFuelPenaltyBreakdown({
          manualAmount: ret.fuelPenaltyAmount,
          pricePerLine: ret.vehicleFuelPenaltyPerLine,
          fuelMaxLines: ret.vehicleFuelMaxLines ?? null,
          deliveryLines: readings.deliveryLines,
          returnLines: readings.returnLines,
        });
        fuelAmount = breakdown.source !== 'NONE' ? breakdown.totalAmount : null;
      } catch {
        fuelAmount = null;
      }
    }
    const lateAmount = ret.lateChargeAmount ?? null;
    const immobilizationTotal = roundMoney((ret.immobilizationCharges ?? []).reduce((acc, c) => acc + c.totalAmount, 0));
    const manualTotal = roundMoney(deductions.reduce((acc, d) => acc + d.amount, 0));
    const totalDeductionsAmount = roundMoney((fuelAmount ?? 0) + (lateAmount ?? 0) + immobilizationTotal + manualTotal);
    const { depositShortfall, suggestedRefundAmount } = summarizeDeposit({
      contractAmount: contractDepositAmount,
      depositedAmount,
      totalDeductionsAmount,
    });

    // --- Puntos automáticos (BR-DEV-GAR-003) ------------------------------------------------------------------------
    const evidenceRows = ret.evidences ?? (await this.returns.listEvidences(returnId, scope)) ?? [];
    const checklistEvidence = evidenceRows.filter(
      (e) => !(e.type === 'PHOTO' && e.zone === RETURN_ALCOHOL_TEST_EVIDENCE_ZONE),
    );
    const photos = checklistEvidence.filter((e) => e.type === 'PHOTO').length;
    const videos = checklistEvidence.filter((e) => e.type === 'VIDEO').length;
    const openDamageLabels = findOpenIncidents(ret.status, ret.damages ?? []);
    const hasVoucher = !!deposit && (!!deposit.payment?.voucherDocumentId || Number(deposit.reservationCreditAmount ?? 0) > 0);
    const receiptsValidated = !depositRequired || (!!deposit && depositedAmount > 0 && hasVoucher);
    const automatic: AutomaticChecks = {
      // 2026-12-04 (O-31): Recepción ya no exige kilometraje ni combustible (se registran en el RNC del checklist).
      receptionComplete:
        !!ret.receivedAt &&
        ret.alcoholTestResult !== null &&
        ret.returnIdentityVerified === true,
      receiptsValidated,
      evidenceComplete: photos >= REQUIRED_RETURN_PHOTOS && videos >= REQUIRED_RETURN_VIDEOS,
      noOpenIncidents: linkedIncidentIds.length === 0,
      damagesResolved: openDamageLabels.length === 0,
    };

    // --- Puntos manuales y estado de la revisión -------------------------------------------------------------------
    const answers = review ? parseManualAnswers(review.manualAnswers) : [];
    const deductionTypes = deductions.map((d) => d.type);
    const manualChecks = MANUAL_CHECK_KEYS.map((key) => {
      const answer = answers.find((a) => a.checkKey === key);
      const deductionType = DEDUCTION_TYPE_BY_CHECK[key];
      const typeTotal = deductionType
        ? roundMoney(deductions.filter((d) => d.type === deductionType).reduce((acc, d) => acc + d.amount, 0))
        : null;
      const amount = key === 'FUEL' ? fuelAmount : key === 'LATE_RETURN' ? lateAmount : typeTotal && typeTotal > 0 ? typeTotal : null;
      return {
        checkKey: key,
        label: MANUAL_CHECK_LABELS[key],
        status: manualCheckStatus(answers, key),
        amount,
        reason: answer?.reason ?? null,
      };
    });
    const reviewed = review?.reviewed === true;
    // BR-DEV-GAR-004: se calcula en vivo; el valor persistido es la foto de auditoría al completar la revisión.
    const canRelease =
      reviewed &&
      allAutomaticChecksPassed(automatic) &&
      missingManualAnswers(answers).length === 0 &&
      checksMissingDeduction(answers, deductionTypes).length === 0;

    const response: DepositReviewResponse = {
      returnId,
      rentalId: ret.rentalId,
      depositRequired,
      contractDepositAmount,
      depositedAmount,
      depositShortfall,
      automaticChecks: {
        ...automatic,
        allPassed: allAutomaticChecksPassed(automatic),
        details: {
          receptionNotes: automatic.receptionComplete ? null : 'Falta recepción física, identidad o alcoholímetro de la recepción.',
          receiptsNotes: !depositRequired
            ? 'No aplica: alquiler con conductor de la empresa (sin garantía).'
            : automatic.receiptsValidated
              ? null
              : 'La garantía no tiene cobro y comprobante validados.',
          evidenceNotes: automatic.evidenceComplete
            ? null
            : `Evidencia incompleta: ${photos} de ${REQUIRED_RETURN_PHOTOS} fotos, ${videos} de ${REQUIRED_RETURN_VIDEOS} videos.`,
          incidentsNotes: automatic.noOpenIncidents ? null : `Incidencias abiertas: ${linkedIncidentIds.map(openIncidentLabel).join(', ')}.`,
          damagesNotes: automatic.damagesResolved ? null : `Daños sin resolver: ${openDamageLabels.join(', ')}.`,
        },
      },
      manualChecks,
      manualDeductions: deductions,
      canRelease,
      reviewed,
      reviewedAt: review?.reviewedAt ? review.reviewedAt.toISOString() : null,
      reviewedBy: review?.reviewedBy ?? null,
      reviewerName: review?.reviewerName ?? null,
      deadlineAt: ret.receivedAt ? depositReviewDeadline(ret.receivedAt).toISOString() : null,
      remainingHours: remainingDepositReviewHours(ret.receivedAt, now),
      fuelPenaltyAmount: fuelAmount,
      manualLateChargeAmount: lateAmount,
      totalDeductionsAmount,
      suggestedRefundAmount,
      version: ret.version,
    };

    return { response, ret, automatic, deductions, answers, depositedAmount, depositRequired };
  }
}
