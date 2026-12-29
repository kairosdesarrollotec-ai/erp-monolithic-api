import { Injectable, Optional } from '@nestjs/common';
import { RentalRepositoryPort } from '../../../rentals/application/ports/rental-repository.port';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ReturnPendingChargeRecord, ReturnRecord, ReturnRepositoryPort, UpsertReturnPendingChargeInput } from '../ports/return-repository.port';
import { RentalDocumentRepositoryPort } from '../../../rentals/application/ports/rental-document-repository.port';
import { ReturnDepositSettlementPort } from '../ports/return-deposit-settlement.port';
import { ReturnOpenIncidentsPort } from '../ports/return-open-incidents.port';
import { ReturnAccessService } from '../services/return-access.service';
import {
  ActiveIncidentsBlockCloseError,
  DepositReturnVoucherRequiredError,
  DepositReviewRequiredError,
  ReturnDepositAlreadySettledError,
  ReturnNoDepositToSettleError,
  ReturnNotFoundError,
  ReturnStateConflictError,
} from '../../domain/return-errors';
import { hasDepositReturnVoucher, isDepositReturnVoucherRequired } from '../../domain/deposit-return-documents';
import { appendNotes, findOpenIncidents, openIncidentLabel, roundMoney } from '../../domain/return-rules';
import { buildDepositSettlementPlan } from '../../domain/return-settlement';
import { resolveDepositedAmount } from '../../../rentals/domain/rental-file-rules';
import { ReturnFuelReadingsPort } from '../ports/return-fuel-readings.port';
import { DepositReviewService } from '../services/deposit-review.service';
import { calculateFuelPenaltyByLines } from '../../domain/damage-calculator';
import { assertCanTransitionReturn } from '../../domain/return-status';
import { CloseFinancialCommand } from './close-financial.command';

/**
 * DEV-08 / BR-DEV-001 / DR-DEV-001 - Cierre y balance financiero de la garantía. La garantía NUNCA se liquida con
 * una incidencia abierta (NFR-KAI-008): ni daños pendientes de evaluar ni incidencias ABIERTAS registradas en el módulo Incidencias. Reembolso + retención deben repartir exactamente la garantía y cubrir
 * los cargos de paralización ya imputados. Escribe los ajustes en la garantía del Alquiler (misma transacción).
 */
@Injectable()
export class CloseFinancialHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    private readonly rentals: RentalRepositoryPort,
    private readonly settlement: ReturnDepositSettlementPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly openIncidentsPort: ReturnOpenIncidentsPort,
    @Optional() private readonly fuelReadings?: ReturnFuelReadingsPort,
    @Optional() private readonly depositReview?: DepositReviewService,
    @Optional() private readonly rentalDocuments?: RentalDocumentRepositoryPort,
  ) {}

  async execute(command: CloseFinancialCommand): Promise<ReturnRecord> {
    const { context, scope } = await this.access.authorize(command, 'CLOSE_FINANCIAL');

    const existing = await this.returns.findById(command.id, scope);
    if (!existing) {
      throw new ReturnNotFoundError(command.id);
    }
    if (existing.status !== 'SIN_DANOS' && existing.status !== 'CON_DANOS') {
      throw new ReturnStateConflictError('cerrar financieramente', existing.status);
    }

    return this.transactionManager.run(async (tx) => {
      const current = await this.returns.findById(command.id, scope, tx);
      if (!current) {
        throw new ReturnNotFoundError(command.id);
      }
      if (current.status !== 'SIN_DANOS' && current.status !== 'CON_DANOS') {
        throw new ReturnStateConflictError('cerrar financieramente', current.status);
      }

      const refundAmount = roundMoney(command.refundAmount);
      const retainedAmount = roundMoney(command.retainedAmount);

      // DR-DEV-001 / O-20: la garantía NUNCA se libera (refundAmount > 0) con incidencia sin resolver
      // vinculada al alquiler (incluyendo estado ABIERTA o VIA_LEGAL). El dinero queda en custodia (refundAmount = 0).
      const linkedIncidentIds = await this.openIncidentsPort.findOpenIncidentIds(
        { rentalId: current.rentalId, returnId: current.id, scope, statuses: ['ABIERTA', 'VIA_LEGAL'] },
        tx,
      );
      const openIncidents = [...findOpenIncidents(current.status, current.damages ?? []), ...linkedIncidentIds.map(openIncidentLabel)];
      if (openIncidents.length > 0 && refundAmount > 0) {
        throw new ActiveIncidentsBlockCloseError(openIncidents);
      }
      assertCanTransitionReturn(current.status, 'CIERRE_FINANCIERO');

      const rental = await this.rentals.findById(current.rentalId, scope, tx);
      const deposit = rental?.deposit ?? null;
      // DEC-ALQ-COMPANY-DRIVER-004: con conductor de la empresa no hay garantia -> cierre financiero sin liberacion (N/A).
      const depositApplicable = rental?.contract?.depositRequired !== false;
      if (!depositApplicable && (refundAmount > 0 || retainedAmount > 0)) {
        throw new ReturnNoDepositToSettleError();
      }
      const immobilizationTotal = roundMoney(
        (current.immobilizationCharges ?? []).reduce((acc, c) => acc + c.totalAmount, 0),
      );
      const lateChargeTotal = roundMoney(current.lateChargeAmount ?? 0);
      // 2026-12-04 (O-31): la única fuente de verdad para combustible es el RNC (Formato 06).
      // Si no hay multa manual, se calcula estrictamente con las líneas del RNC (entrega vs. devolución x precio por línea).
      // Nunca usa fuelLevelAtReturn (deprecado en Recepción).
      let fuelByLines: number | null = null;
      let rncReadings: {
        deliveryLines: number | null;
        returnLines: number | null;
        deliveryOdometerKm?: number | null;
        returnOdometerKm?: number | null;
      } | null = null;
      if (this.fuelReadings) {
        rncReadings = await this.fuelReadings.findLines(
          { vehicleId: current.vehicleId, rentalId: current.rentalId, returnId: current.id, scope },
          tx,
        );
        if (current.fuelPenaltyAmount === null || current.fuelPenaltyAmount === undefined) {
          fuelByLines = calculateFuelPenaltyByLines(
            rncReadings.deliveryLines,
            rncReadings.returnLines,
            current.vehicleFuelPenaltyPerLine,
          );
        }
      }
      const fuelPenaltyTotal = roundMoney(
        current.fuelPenaltyAmount !== null && current.fuelPenaltyAmount !== undefined
          ? current.fuelPenaltyAmount
          : fuelByLines !== null
            ? fuelByLines
            : 0,
      );
      // Decisión 28-oct (opción 1): si la garantía ya se liquidó antes (p. ej. retenida por una falta grave de ampliación, BR-ALQ-013),
      // el cierre financiero continúa sin mover la garantía; no hay nada que devolver (refundAmount > 0 sería un error).
      const depositAlreadySettled = !!deposit && deposit.status !== 'HELD';
      if (depositAlreadySettled && refundAmount > 0) {
        throw new ReturnDepositAlreadySettledError(deposit!.status);
      }
      const depositedAmount = resolveDepositedAmount(
        deposit
          ? {
              originalAmount: Number(deposit.originalAmount),
              reservationCreditAmount: Number(deposit.reservationCreditAmount ?? 0),
              paymentAmount:
                'paymentAmount' in deposit
                  ? (deposit as { paymentAmount?: unknown }).paymentAmount
                  : deposit.payment?.amount,
              status: deposit.status,
            }
          : null,
      );
      // BR-DEV-GAR-004/006 (Duodécima tanda): la liquidación exige la revisión previa completada y conforme, y descuenta
      // las deducciones manuales registradas (limpieza, llanta, otros). Reembolso + retenido = garantía depositada.
      let manualDeductionsTotal = 0;
      if (this.depositReview && deposit && !depositAlreadySettled && depositApplicable) {
        const review = await this.depositReview.compute({ returnId: current.id, scope, now: new Date(), tx });
        if (!review.response.reviewed || !review.response.canRelease) {
          throw new DepositReviewRequiredError();
        }
        manualDeductionsTotal = roundMoney(review.deductions.reduce((acc, d) => acc + d.amount, 0));
      }
      // Devolucion de la garantia: el voucher firmado es siempre obligatorio al liquidar (tras bandera, apagada por defecto).
      if (this.rentalDocuments && isDepositReturnVoucherRequired() && deposit && !depositAlreadySettled && depositApplicable) {
        const documents = await this.rentalDocuments.list(current.rentalId, scope);
        if (!hasDepositReturnVoucher(documents)) {
          throw new DepositReturnVoucherRequiredError();
        }
      }
      const plan = deposit && !depositAlreadySettled
        ? buildDepositSettlementPlan({
            originalAmount: depositedAmount ?? Number(deposit.originalAmount),
            refundAmount,
            retainedAmount,
            immobilizationTotal,
            lateChargeAmount: lateChargeTotal,
            fuelPenaltyAmount: fuelPenaltyTotal,
            manualDeductionsAmount: manualDeductionsTotal,
          })
        : null;

      const updated = await this.returns.update(
        {
          id: command.id,
          scope,
          expectedVersion: command.expectedVersion,
          status: 'CIERRE_FINANCIERO',
          finalSettlementAmount: retainedAmount,
          ...(current.fuelPenaltyAmount === null || current.fuelPenaltyAmount === undefined
            ? { fuelPenaltyAmount: fuelPenaltyTotal }
            : {}),
          notes: appendNotes(current.notes, command.notes),
          updatedBy: command.firebaseUid,
        },
        tx,
      );

      let depositApplied = false;
      if (plan) {
        const result = await this.settlement.settleDeposit(
          {
            rentalId: updated.rentalId,
            status: plan.status,
            adjustments: plan.adjustments,
            authorizedBy: command.firebaseUid,
          },
          tx,
        );
        depositApplied = result.applied;
      }

      // H-D2 y H-D5 (10-dic-2026):
      // - Sin garantía (H-D2): multa de combustible, daños, retraso y paralización pasan a return_pending_charges.
      // - Con garantía (H-D5): si totalCargos supera la garantía, el excedente se registra como cargo pendiente
      //   idempotente (concept: 'EXCEDENTE_GARANTIA') para que no se pierda al archivar.
      const damagesTotal = roundMoney(
        (current.damages ?? []).reduce((acc, d) => acc + (d.estimatedAmount ?? 0), 0),
      );
      const totalChargesAmount = roundMoney(
        damagesTotal + fuelPenaltyTotal + lateChargeTotal + immobilizationTotal + manualDeductionsTotal,
      );
      const guaranteeAmount = depositApplicable
        ? (depositedAmount ?? (deposit ? roundMoney(Number(deposit.originalAmount)) : null))
        : null;
      const guaranteeExcessAmount =
        depositApplicable && guaranteeAmount !== null
          ? roundMoney(Math.max(0, totalChargesAmount - guaranteeAmount))
          : 0;

      let pendingCharges: ReturnPendingChargeRecord[] = updated.pendingCharges ?? [];
      const separateDrafts: UpsertReturnPendingChargeInput[] = [];
      if (!depositApplicable) {
        if (fuelPenaltyTotal > 0) {
          separateDrafts.push({
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
            returnId: updated.id,
            rentalId: updated.rentalId,
            customerId: updated.customerId,
            concept: 'MULTA_COMBUSTIBLE',
            description: 'Multa por combustible faltante',
            amount: fuelPenaltyTotal,
            currency: 'PEN',
            createdBy: command.firebaseUid,
          });
        }
        if (damagesTotal > 0) {
          separateDrafts.push({
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
            returnId: updated.id,
            rentalId: updated.rentalId,
            customerId: updated.customerId,
            concept: 'DANO',
            description: 'Cargo por daños registrados en devolución',
            amount: damagesTotal,
            currency: 'PEN',
            createdBy: command.firebaseUid,
          });
        }
        if (lateChargeTotal > 0) {
          separateDrafts.push({
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
            returnId: updated.id,
            rentalId: updated.rentalId,
            customerId: updated.customerId,
            concept: 'RETRASO',
            description: 'Cargo por retraso en devolución',
            amount: lateChargeTotal,
            currency: 'PEN',
            createdBy: command.firebaseUid,
          });
        }
        if (immobilizationTotal > 0) {
          separateDrafts.push({
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
            returnId: updated.id,
            rentalId: updated.rentalId,
            customerId: updated.customerId,
            concept: 'PARALIZACION',
            description: 'Cargo por paralización del vehículo',
            amount: immobilizationTotal,
            currency: 'PEN',
            createdBy: command.firebaseUid,
          });
        }
      } else if (guaranteeExcessAmount > 0) {
        separateDrafts.push({
          organizationId: context.organizationId,
          operatingCompanyId: context.companyId,
          branchId: context.branchId,
          returnId: updated.id,
          rentalId: updated.rentalId,
          customerId: updated.customerId,
          concept: 'EXCEDENTE_GARANTIA',
          description: 'Saldo por daños y multas que excede la garantía',
          amount: guaranteeExcessAmount,
          currency: 'PEN',
          createdBy: command.firebaseUid,
        });
      }

      if (separateDrafts.length > 0) {
        if (this.returns.upsertPendingCharges) {
          pendingCharges = await this.returns.upsertPendingCharges(separateDrafts, tx);
        } else {
          const nowCharge = new Date();
          pendingCharges = separateDrafts.map((d, idx) => ({
            id: `pending-${updated.id}-${idx + 1}`,
            ...d,
            currency: d.currency ?? 'PEN',
            status: 'PENDING',
            createdAt: nowCharge,
          }));
        }
      }

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: updated.rentalId,
          action: 'RETURN_FINANCIAL_CLOSED',
          changes: {
            returnId: updated.id,
            refundAmount,
            retainedAmount,
            immobilizationTotal,
            lateChargeTotal,
            fuelPenaltyTotal,
            manualDeductionsTotal,
            depositApplicable,
            depositAlreadySettled,
            depositStatus: plan?.status,
            depositAdjusted: depositApplied,
            fuelPenaltyReference: fuelPenaltyTotal,
            ...(!depositApplicable
              ? {
                  retenidoDeGarantia: 0,
                  cargosAparte: pendingCharges.map((c) => ({ concepto: c.concept, monto: c.amount })),
                }
              : guaranteeExcessAmount > 0
                ? {
                    saldoPendienteCobro: { monto: guaranteeExcessAmount, moneda: 'PEN' },
                    cargosAparte: pendingCharges.map((c) => ({ concepto: c.concept, monto: c.amount })),
                  }
                : {}),
          },
        },
        tx,
      );
      await this.outboxRepository.publish(
        {
          aggregateType: 'return',
          aggregateId: updated.id,
          eventType: 'PagoAjustado.v1',
          payload: {
            returnId: updated.id,
            rentalId: updated.rentalId,
            customerId: updated.customerId,
            concept: 'DEPOSIT_SETTLEMENT',
            refundAmount,
            retainedAmount,
            depositApplicable,
            depositStatus: plan?.status ?? null,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
          },
        },
        tx,
      );

      const effectiveRetainedAmount = !depositApplicable
        ? null
        : depositAlreadySettled && deposit?.status === 'RETAINED' && retainedAmount === 0
          ? guaranteeAmount
          : retainedAmount;
      const effectiveRefundedAmount = !depositApplicable
        ? null
        : depositAlreadySettled
          ? 0
          : refundAmount;
      const extraToCollect =
        depositApplicable && guaranteeAmount !== null && effectiveRetainedAmount !== null
          ? roundMoney(Math.max(effectiveRetainedAmount - guaranteeAmount, guaranteeExcessAmount, 0))
          : null;

      return {
        ...updated,
        guaranteeAmount,
        retainedAmount: effectiveRetainedAmount,
        refundedAmount: effectiveRefundedAmount,
        extraToCollect,
        pendingCharges,
        ...(rncReadings
          ? {
              deliveryOdometerKm: rncReadings.deliveryOdometerKm ?? null,
              deliveryFuelLines: rncReadings.deliveryLines,
              returnOdometerKm: rncReadings.returnOdometerKm ?? null,
              returnFuelLines: rncReadings.returnLines,
            }
          : {}),
      };
    });
  }
}
