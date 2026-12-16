import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { RentalRepositoryPort, RentalRecord, FormalizeContractPaymentInput, FormalizeContractRentPaymentInput } from '../ports/rental-repository.port';
import { ContractTemplateResolver } from '../services/contract-template-resolver';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import {
  CompanyDriverRateInvalidError,
  DepositNotApplicableWithCompanyDriverError,
  ExternalAgentVerificationRequiredError,
  DoubleDepositApprovalRequiredError,
  FormalizeRequiresNotaryEvaluationError,
  GuaranteeBelowRequiredError,
  GuaranteePaymentProofRequiredError,
  RentPaymentProofRequiredError,
  GuaranteeVoucherNotFoundError,
  InvalidRentAmountError,
  RentPaymentRequiredError,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import { computeDepositBreakdown, computeNoDepositBreakdown, resolveReservationCredit, toCents, fromCents, ReservationCreditResolution } from '../../domain/reservation-credit';
import { requiredGuarantee } from '../../domain/guarantee-requirement';
import {
  missingPaymentProof,
  PAYMENT_METHODS,
  PaymentMethod,
  toPaymentSplitRecord,
  validateSecondaryPayment,
  type PaymentSplitRecord,
  type SecondaryPaymentInput,
} from '../../../reservations/domain/reservation-payment-method';
import { InvalidSplitPaymentError } from '../../../reservations/domain/reservation-errors';
import { contractVariantCode, contractVariantLabel, isCompanyDriverVariantCode } from '../../domain/contract-variant';
import { computeRentalCosts, VehicleRates } from '../../domain/rental-file-rules';
import { resolveBillingWindow } from '../../domain/billing-window';
import { computeCompanyDriverCharge, normalizeManualDailyRate } from '../../domain/company-driver-charge';
import { buildRentalChargeBreakdown } from '../../domain/rental-charge-breakdown';
import { FormalizeContractCommand } from './formalize-contract.command';

/**
 * ALQ-06 / BR-DOC-002 / BR-DOC-003 - Formalización de Contrato y Garantía.
 * TDD-03-alquiler.md seccion 10.1 / 11.3
 * Transiciona Rental de CONTRACTING a PENDING_DELIVERY.
 *
 * Russbel 22-oct-2026:
 * - Decision 2: el monto de la reserva se traslada ÍNTEGRO a la garantía y se cobra solo la diferencia; NO hay saldo a
 *   favor (validacion defensiva 422 RESERVATION_EXCEEDS_GUARANTEE si la reserva superara la garantia; ya no se escribe
 *   `reservationCreditExcess`).
 * - Matriz notarial: la garantía exigida sale de la tarifa de Flota (`Vehicle.depositMinimum`) y se DUPLICA con
 *   DOUBLE_DEPOSIT (la tercera vía no la duplica). `depositAmount` es opcional (default = exigida); menor a la exigida -> 422
 *   INVALID_DEPOSIT_AMOUNT. La tercera vía exige el documento de responsabilidad firmado (RESPONSIBILITY_DOCUMENT).
 * - Decision 8 (ALQ P-01, BR-ALQ-011): si hay diferencia a cobrar, comprobante obligatorio (medio, nº de operación/recibo,
 *   pagador, comprobante subido); si paga un agente externo, verificación adicional (422
 *   EXTERNAL_AGENT_VERIFICATION_REQUIRED). Si la reserva cubre toda la garantía no hay cobro ni comprobante.
 */
@Injectable()
export class FormalizeContractHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly templateResolver: ContractTemplateResolver,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
  ) {}

  async execute(command: FormalizeContractCommand): Promise<RentalRecord> {
    // DEC-ALQ-COMPANY-DRIVER-004: con conductor de la empresa se OMITE la garantia (Ficha AS-IS 5-ago, BR-DOC-003).
    const depositRequired = command.contractVariant?.withCompanyDriver !== true;
    if (!depositRequired) {
      if (command.depositAmount && Number(command.depositAmount) > 0) {
        throw new DepositNotApplicableWithCompanyDriverError();
      }
    } else if (command.depositAmount !== undefined && Number(command.depositAmount) <= 0) {
      throw new BadRequestException({
        code: 'INVALID_DEPOSIT_AMOUNT',
        detail: 'El monto de garantía debe ser mayor a cero.',
      });
    }

    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'FORMALIZE_CONTRACT', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.rentals.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Alquiler no encontrado.');
    }
    if (existing.status === 'NOTARY_EVALUATION') {
      if (
        existing.notaryEvaluation?.result === 'DOUBLE_DEPOSIT' &&
        !existing.notaryEvaluation.approvedBy
      ) {
        throw new DoubleDepositApprovalRequiredError();
      }
      throw new FormalizeRequiresNotaryEvaluationError();
    }
    if (existing.status !== 'CONTRACTING') {
      throw new RentalStateConflictError('formalizar contrato en', existing.status);
    }

    // Bloque F3 (15-dic-2026): DOUBLE_DEPOSIT (política v3+) exige autorización de Gerencia y biométrico RENIEC favorable.
    const notaryEval = existing.notaryEvaluation;
    const isV3DoubleDeposit =
      notaryEval?.result === 'DOUBLE_DEPOSIT' && (notaryEval.policyVersion ?? 0) >= 3;
    if (isV3DoubleDeposit) {
      if (!notaryEval.approvedBy) {
        throw new DoubleDepositApprovalRequiredError();
      }
      if (notaryEval.identityMode !== 'RENIEC' || notaryEval.reniecVerified !== true) {
        throw new DoubleDepositApprovalRequiredError(
          'El alquiler sin notaría con doble garantía requiere verificación biométrica RENIEC favorable registrada y autorización de Gerencia.',
        );
      }
    }

    // Garantia exigida (tarifa de Flota x multiplicador notarial) y monto/moneda efectivos.
    const notaryResult = existing.notaryEvaluation?.result ?? null;
    const required = requiredGuarantee(existing.vehicleDepositMinimum, notaryResult, {
      approvedBy: existing.notaryEvaluation?.approvedBy ?? null,
      policyVersion: existing.notaryEvaluation?.policyVersion ?? null,
    });
    let depositAmount = command.depositAmount;
    if (depositRequired) {
      if (depositAmount === undefined) {
        if (!required) {
          throw new BadRequestException({
            code: 'INVALID_DEPOSIT_AMOUNT',
            detail: 'El vehículo no tiene garantía definida en Flota: indique el monto de la garantía (depositAmount).',
          });
        }
        depositAmount = required.amount;
      } else if (required && toCents(depositAmount) < toCents(required.amount)) {
        throw new GuaranteeBelowRequiredError(depositAmount, required.amount, required.multiplier);
      }
      if (command.depositAmount !== undefined && !command.depositCurrency) {
        throw new BadRequestException({
          code: 'INVALID_DEPOSIT_CURRENCY',
          detail: 'La moneda de la garantía es obligatoria.',
        });
      }
    }
    const depositCurrency = command.depositCurrency ?? 'PEN';

    const resolved = await this.templateResolver.resolve(
      command.companyId,
      context.organizationId,
      command.contractVariant,
    );
    if (!resolved.template) {
      throw new BadRequestException({
        code: 'NO_ACTIVE_CONTRACT_TEMPLATE',
        detail: command.contractVariant
          ? `La empresa no tiene una plantilla de contrato vigente para ${contractVariantLabel(command.contractVariant)}.`
          : 'La empresa no tiene una plantilla de contrato de alquiler vigente configurada.',
      });
    }
    const templateId = resolved.template.id;
    const contractVariant = command.contractVariant ? contractVariantCode(command.contractVariant) : undefined;

    return this.transactionManager.run(async (tx) => {
      const current = await this.rentals.findById(command.id, scope, tx);
      if (!current) {
        throw new NotFoundException('Alquiler no encontrado.');
      }
      if (current.status === 'NOTARY_EVALUATION') {
        throw new FormalizeRequiresNotaryEvaluationError();
      }
      if (current.status !== 'CONTRACTING') {
        throw new RentalStateConflictError('formalizar contrato en', current.status);
      }

      // Tercera via (BR-ALQ-004 / DAT-ALQ-008) y doble garantia sin notaria v3+ (Bloque F3):
      // exigen documento de responsabilidad firmado antes de formalizar.
      const requiresResponsibilityDoc =
        depositRequired &&
        (current.notaryEvaluation?.result === 'THIRD_PATH_ELIGIBLE' ||
          (current.notaryEvaluation?.result === 'DOUBLE_DEPOSIT' &&
            (current.notaryEvaluation.policyVersion ?? 0) >= 3));
      if (
        requiresResponsibilityDoc &&
        (await this.rentals.countRentalDocumentsByType(command.id, 'RESPONSIBILITY_DOCUMENT', tx)) === 0
      ) {
        throw new UnprocessableEntityException({
          code: 'RESPONSIBILITY_DOCUMENT_REQUIRED',
          detail:
            current.notaryEvaluation?.result === 'DOUBLE_DEPOSIT'
              ? 'El alquiler sin notaría con doble garantía exige el documento de responsabilidad firmado (RESPONSIBILITY_DOCUMENT) antes de formalizar.'
              : 'La tercera vía exige el documento de responsabilidad firmado: suba un documento RESPONSIBILITY_DOCUMENT antes de formalizar.',
        });
      }

      // DEC-ALQ-RESERVA-ANTICIPO-001 (7-dic-2026, Russbel con Fiorella) + G-01:
      // La reserva es siempre anticipo íntegro de la garantía; nunca se descuenta del alquiler salvo con
      // conductor de la empresa (!depositRequired). No hay saldo a favor.
      const creditSource = current.reservationId
        ? await this.rentals.findReservationCreditSource(current.reservationId, tx)
        : null;
      const credit: ReservationCreditResolution = resolveReservationCredit(creditSource);
      const noDeposit = depositRequired ? null : computeNoDepositBreakdown(credit);
      const breakdown = depositRequired
        ? computeDepositBreakdown(depositAmount as string, depositCurrency, credit)
        : {
            totalAmount: '0.00',
            reservationCreditAmount: '0.00',
            reservationCreditExcess: '0.00',
            amountToCollect: '0.00',
            currency: credit.currency ?? depositCurrency,
          };

      // Decision 8: comprobante del cobro de garantía (solo si hay diferencia a cobrar no cubierta previamente).
      const existingGuaranteePaidCents = current.deposit?.payment ? toCents(current.deposit.payment.amount) : 0;
      const mustCollect = depositRequired && toCents(breakdown.amountToCollect) > existingGuaranteePaidCents;
      const payment = mustCollect ? await this.resolvePayment(command, breakdown.amountToCollect, tx) : undefined;

      // Decisión 30-nov: El alquiler y la garantía se cobran en el mismo paso. No se formaliza con alquiler pendiente.
      const vehicle = await this.rentals.findVehicleById(current.vehicleId, tx);
      const vehicleRates: VehicleRates = {
        dailyRate: (vehicle as any)?.dailyRate ?? 100,
        rateNormal: (vehicle as any)?.rateNormal ?? null,
        ratePlus: (vehicle as any)?.ratePlus ?? null,
        rateLibre: (vehicle as any)?.rateLibre ?? null,
      };
      // N17: un alquiler directo aún no tiene fechas; se factura con los días de la cotización de su consulta.
      const inquiryForDays =
        !current.reservationId && !current.expectedEndAt && current.inquiryId
          ? await this.rentals.findInquiryForRental(current.inquiryId, scope.organizationId, tx)
          : null;
      const billingWindow = resolveBillingWindow({
        startAt: current.startAt,
        expectedEndAt: current.expectedEndAt,
        estimatedDays: inquiryForDays?.quotations[0]?.estimatedDays ?? null,
        fallbackStartAt: current.createdAt ?? new Date(),
      });
      const costs = computeRentalCosts({
        planCode: current.planCode,
        vehicle: vehicleRates,
        startAt: billingWindow.startAt,
        expectedEndAt: billingWindow.expectedEndAt,
        airportServiceAmount: null,
        lateFee: null,
        fuelPenalty: null,
      });
      let totalRentCents = toCents(costs.rentalTotal);

      const withCompanyDriver =
        command.contractVariant?.withCompanyDriver === true ||
        isCompanyDriverVariantCode(current.contract?.contractVariant);
      let normalizedCommandDriverRate: string | undefined;
      if (command.companyDriverDailyRate !== undefined) {
        const normalized = normalizeManualDailyRate(command.companyDriverDailyRate);
        if (!normalized) {
          throw new CompanyDriverRateInvalidError();
        }
        normalizedCommandDriverRate = normalized;
      }
      const effectiveManualDriverRate = normalizedCommandDriverRate ?? current.companyDriverDailyRate;
      const driverCharge = withCompanyDriver
        ? computeCompanyDriverCharge({
            dailyRate: process.env.COMPANY_DRIVER_DAILY_RATE,
            currency: 'PEN',
            manualDailyRate: effectiveManualDriverRate,
            startAt: billingWindow.startAt,
            expectedEndAt: billingWindow.expectedEndAt,
          })
        : null;
      if (driverCharge?.configured) {
        totalRentCents += toCents(driverCharge.total);
      }

      // Pagos de alquiler ya registrados previamente (en caso de re-formalización tras reapertura)
      const existingRentPaidCents = (current.payments ?? [])
        .filter((p) => p.status !== 'VOIDED')
        .reduce((acc, p) => acc + toCents(p.amount), 0);

      // DEC-ALQ-RESERVA-ANTICIPO-001 (7-dic-2026, Russbel con Fiorella): único caso en que la reserva
      // se descuenta del alquiler = alquiler con conductor de la empresa (!depositRequired, sin garantía).
      // Si el crédito supera el alquiler, el alquiler exigido es 0 y el sobrante NO se devuelve ni se guarda
      // como saldo a favor: solo queda registrado en auditoría (`reservationCreditUnapplied`).
      const rentPendingBeforeCreditCents = Math.max(0, totalRentCents - existingRentPaidCents);
      const companyDriverCreditCents = !depositRequired && credit.applicable ? toCents(credit.amount) : 0;
      const creditAppliedToRentCents = Math.min(companyDriverCreditCents, rentPendingBeforeCreditCents);
      const reservationCreditUnappliedCents = Math.max(0, companyDriverCreditCents - rentPendingBeforeCreditCents);

      const requiredRentCents = Math.max(0, rentPendingBeforeCreditCents - creditAppliedToRentCents);
      const nowIso = new Date().toISOString();
      const chargeBreakdown = buildRentalChargeBreakdown({
        currency: 'PEN',
        rentalDailyRate: costs.dailyRate,
        days: costs.daysCount,
        rentalSubtotal: costs.rentalTotal,
        companyDriver:
          driverCharge?.configured
            ? {
                dailyRate: Number(driverCharge.dailyRate),
                days: driverCharge.days,
                subtotal: Number(driverCharge.total),
                registeredBy: command.firebaseUid,
                registeredAt: nowIso,
              }
            : null,
        reservationCreditApplied: Number(fromCents(creditAppliedToRentCents)),
      });

      if (requiredRentCents > 0) {
        if (!command.rentPayment) {
          throw new RentPaymentRequiredError();
        }
        if (toCents(command.rentPayment.amount) < requiredRentCents) {
          throw new InvalidRentAmountError(
            command.rentPayment.amount,
            fromCents(requiredRentCents),
          );
        }
      } else if (command.rentPayment && toCents(command.rentPayment.amount) < 0) {
        throw new InvalidRentAmountError(
          command.rentPayment.amount,
          fromCents(requiredRentCents),
        );
      }

      const resolvedRentPayment =
        command.rentPayment && (requiredRentCents > 0 || toCents(command.rentPayment.amount) > 0)
          ? await this.resolveRentPayment(command, tx)
          : undefined;
      const rentPayment = resolvedRentPayment
        ? { ...resolvedRentPayment, breakdownLines: chargeBreakdown.lines }
        : undefined;

      const companyDriverServiceLine =
        withCompanyDriver && driverCharge?.configured
          ? {
              concept: 'SERVICIO_CONDUCTOR' as const,
              dailyRate: driverCharge.dailyRate,
              days: driverCharge.days,
              subtotal: driverCharge.total,
              currency: driverCharge.currency,
              registeredBy: command.firebaseUid,
            }
          : undefined;

      const updated = await this.rentals.formalizeContract(
        {
          rentalId: command.id,
          scope,
          expectedVersion: command.expectedVersion,
          templateId,
          documentRef: command.documentRef,
          depositRequired,
          depositAmount: breakdown.totalAmount,
          currency: breakdown.currency,
          reservationCreditAmount: breakdown.reservationCreditAmount,
          reservationCreditExcess: breakdown.reservationCreditExcess,
          contractVariant,
          updatedBy: command.firebaseUid,
          signatureData: command.signatureData,
          fingerprintTaken: command.fingerprintTaken === true,
          fingerprintMarkedBy: command.firebaseUid,
          fingerprintMarkedAt: new Date(),
          payment,
          rentPayment,
          ...(normalizedCommandDriverRate ? { companyDriverDailyRate: normalizedCommandDriverRate } : {}),
          ...(companyDriverServiceLine ? { companyDriverServiceLine } : {}),
        },
        tx,
      );

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: updated.id,
          action: 'CONTRACT_FORMALIZED',
          changes: {
            templateId,
            contractVariant: contractVariant ?? null,
            templateFallbackUsed: resolved.fallbackUsed,
            documentRef: command.documentRef,
            fingerprintTaken: command.fingerprintTaken === true,
            fingerprintMarkedBy: command.firebaseUid,
            fingerprintMarkedAt: nowIso,
            depositRequired,
            depositAmount: breakdown.totalAmount,
            depositCurrency: depositRequired ? breakdown.currency : null,
            requiredGuarantee: required,
            notaryResult,
            reservationId: current.reservationId,
            reservationCreditApplied: credit.applicable && depositRequired,
            reservationCreditReason: credit.reason,
            reservationCreditAmount: breakdown.reservationCreditAmount,
            // DEC-ALQ-RESERVA-ANTICIPO-001 (7-dic-2026): con conductor de empresa el crédito reduce el alquiler;
            // si el crédito supera el alquiler, el sobrante no se devuelve ni queda como saldo a favor y se audita aquí.
            reservationCreditAppliedToRent: fromCents(creditAppliedToRentCents),
            reservationCreditUnapplied: fromCents(reservationCreditUnappliedCents),
            unappliedReservationAmount: noDeposit?.unappliedReservationAmount ?? '0.00',
            amountCollected: breakdown.amountToCollect,
            chargeBreakdown,
            rentPayment: rentPayment
              ? {
                  amount: rentPayment.amount,
                  currency: rentPayment.currency ?? 'PEN',
                  method: rentPayment.method,
                  operationNumber: rentPayment.operationNumber ?? null,
                  payerName: rentPayment.payerName ?? null,
                  voucherDocumentId: rentPayment.voucherDocumentId ?? null,
                  split: rentPayment.split ?? null,
                  breakdownLines: chargeBreakdown.lines,
                }
              : null,
            payment: payment
              ? {
                  method: payment.method,
                  operationNumber: payment.operationNumber ?? null,
                  payerName: payment.payerName,
                  payerDocumentNumber: payment.payerDocumentNumber ?? null,
                  payerIsExternalAgent: payment.payerIsExternalAgent,
                  externalAgentVerifiedBy: payment.externalAgentVerifiedBy ?? null,
                  voucherDocumentId: payment.voucherDocumentId ?? null,
                  split: payment.split ?? null,
                }
              : null,
            newStatus: 'PENDING_DELIVERY',
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: updated.id,
          eventType: 'ContratoFirmado.v1',
          payload: {
            rentalId: updated.id,
            documentRef: command.documentRef,
            signedAt: new Date().toISOString(),
          },
        },
        tx,
      );

      // Sin garantia no hay pago de garantia que registrar.
      if (depositRequired) await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: updated.id,
          eventType: 'PagoRegistrado.v1',
          payload: {
            rentalId: updated.id,
            depositAmount: breakdown.totalAmount,
            currency: breakdown.currency,
            reservationCreditAmount: breakdown.reservationCreditAmount,
            reservationCreditExcess: '0.00',
            amountCollected: breakdown.amountToCollect,
            type: 'SECURITY_DEPOSIT',
            method: payment?.method ?? null,
            operationNumber: payment?.operationNumber ?? null,
            payerName: payment?.payerName ?? null,
            payerIsExternalAgent: payment?.payerIsExternalAgent ?? false,
            voucherDocumentId: payment?.voucherDocumentId ?? null,
          },
        },
        tx,
      );

      return updated;
    });
  }

  /**
   * Decision 8 / BR-ALQ-011: valida y arma el comprobante del cobro de la garantia. Regla propuesta (PROPUESTO):
   * comprobante obligatorio para todos los medios; en EFECTIVO basta el nº de recibo o el comprobante. Si paga un
   * agente externo: documento del pagador + verificacion adicional confirmada.
   */
  private async resolvePayment(
    command: FormalizeContractCommand,
    amountToCollect: string,
    tx: Prisma.TransactionClient,
  ): Promise<FormalizeContractPaymentInput> {
    const input = command.guaranteePayment ?? command.payment;
    if (!input) {
      throw new GuaranteePaymentProofRequiredError(['payment (medio, nº de operación, pagador y comprobante)']);
    }
    if (!PAYMENT_METHODS.includes(input.method as PaymentMethod)) {
      throw new BadRequestException({
        code: 'INVALID_PAYMENT_METHOD',
        detail: `Medio de pago no válido. Use ${PAYMENT_METHODS.join(', ')}.`,
      });
    }
    const missing = missingPaymentProof({
      method: input.method as PaymentMethod,
      operationNumber: input.operationNumber,
      payerName: input.payerName,
      voucherDocumentId: input.voucherDocumentId,
    });
    if (missing.length > 0) {
      throw new GuaranteePaymentProofRequiredError(missing);
    }
    if (input.payerIsExternalAgent && (!input.externalAgentVerified || !input.payerDocumentNumber?.trim())) {
      throw new ExternalAgentVerificationRequiredError();
    }
    if (input.voucherDocumentId) {
      const voucher = await this.rentals.findRentalDocumentById(input.voucherDocumentId, command.id, tx);
      if (!voucher || voucher.documentType !== 'PAYMENT_VOUCHER') {
        throw new GuaranteeVoucherNotFoundError();
      }
    }
    return {
      amount: amountToCollect,
      method: input.method,
      operationNumber: input.operationNumber,
      payerName: input.payerName,
      payerDocumentNumber: input.payerDocumentNumber,
      payerIsExternalAgent: input.payerIsExternalAgent,
      externalAgentVerifiedBy: input.payerIsExternalAgent ? command.firebaseUid : undefined,
      voucherDocumentId: input.voucherDocumentId,
      registeredBy: command.firebaseUid,
      split: await this.resolveSecondaryPayment(
        amountToCollect,
        input.secondary,
        { method: input.method as PaymentMethod, operationNumber: input.operationNumber },
        input.payerName,
        command.id,
        tx,
      ),
    };
  }

  /**
   * Pago dividido (16-dic-2026): valida la segunda parte (otro medio) contra el total y su comprobante.
   */
  private async resolveSecondaryPayment(
    totalAmount: string,
    secondary: SecondaryPaymentInput | undefined,
    primary: { method: PaymentMethod; operationNumber?: string },
    payerName: string | undefined,
    rentalId: string,
    tx: Prisma.TransactionClient,
  ): Promise<PaymentSplitRecord | null> {
    if (!secondary) return null;
    if (!PAYMENT_METHODS.includes(secondary.method)) {
      throw new BadRequestException({
        code: 'INVALID_PAYMENT_METHOD',
        detail: `Medio de pago no válido para el segundo pago. Use ${PAYMENT_METHODS.join(', ')}.`,
      });
    }
    const issue = validateSecondaryPayment(totalAmount, secondary, primary);
    if (issue) {
      throw new InvalidSplitPaymentError(issue);
    }
    const missing = missingPaymentProof({
      method: secondary.method,
      operationNumber: secondary.operationNumber,
      payerName: payerName ?? 'pagador',
      voucherDocumentId: secondary.voucherDocumentId,
    });
    if (missing.length > 0) {
      throw new GuaranteePaymentProofRequiredError(missing.map((m) => `segundo medio: ${m}`));
    }
    if (secondary.voucherDocumentId) {
      const voucher = await this.rentals.findRentalDocumentById(secondary.voucherDocumentId, rentalId, tx);
      if (!voucher || voucher.documentType !== 'PAYMENT_VOUCHER') {
        throw new GuaranteeVoucherNotFoundError();
      }
    }
    return toPaymentSplitRecord(secondary);
  }

  /**
   * TAREA 4 (Ola 2): Valida y arma el pago independiente de alquiler.
   */
  private async resolveRentPayment(
    command: FormalizeContractCommand,
    tx: Prisma.TransactionClient,
  ): Promise<FormalizeContractRentPaymentInput | undefined> {
    const input = command.rentPayment;
    if (!input) return undefined;
    if (!PAYMENT_METHODS.includes(input.method as PaymentMethod)) {
      throw new BadRequestException({
        code: 'INVALID_PAYMENT_METHOD',
        detail: `Medio de pago no válido para alquiler. Use ${PAYMENT_METHODS.join(', ')}.`,
      });
    }
    if (Number(input.amount) <= 0) {
      throw new BadRequestException({
        code: 'INVALID_PAYMENT_AMOUNT',
        detail: 'El monto de pago de alquiler debe ser mayor a cero.',
      });
    }
    // Voucher obligatorio en todo pago de alquiler (cualquier medio); lo demas lo verifica el negocio a mano.
    const missingProof: string[] = [];
    if (input.method !== 'EFECTIVO' && !input.operationNumber?.trim()) missingProof.push('operationNumber');
    if (!input.voucherDocumentId) missingProof.push('voucherDocumentId');
    if (missingProof.length > 0) {
      throw new RentPaymentProofRequiredError(missingProof);
    }
    const voucher = await this.rentals.findRentalDocumentById(input.voucherDocumentId as string, command.id, tx);
    if (!voucher || voucher.documentType !== 'PAYMENT_VOUCHER') {
      throw new GuaranteeVoucherNotFoundError();
    }
    return {
      amount: input.amount,
      currency: input.currency ?? 'PEN',
      method: input.method,
      operationNumber: input.operationNumber,
      payerName: input.payerName,
      payerDocumentNumber: input.payerDocumentNumber,
      voucherDocumentId: input.voucherDocumentId,
      registeredBy: command.firebaseUid,
      split: await this.resolveSecondaryPayment(
        input.amount,
        input.secondary,
        { method: input.method as PaymentMethod, operationNumber: input.operationNumber },
        input.payerName,
        command.id,
        tx,
      ),
    };
  }
}
