import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  FormalizeContractInput,
  SaveNotaryEvaluationInput,
  ApproveNotaryExceptionInput,
} from '../../application/ports/rental-repository.port';

@Injectable()
export class PrismaRentalNotaryContractPersistence {
  constructor(private readonly prisma: PrismaService) {}

  async saveNotaryEvaluation(
    input: SaveNotaryEvaluationInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.notaryEvaluation.upsert({
      where: { rentalId: input.rentalId },
      create: {
        rentalId: input.rentalId,
        policyVersion: input.policyVersion,
        result: input.result,
        reason: input.reason,
        approvedBy: input.approvedBy,
        justification: input.justification,
        biometricVerified: input.biometricVerified ?? false,
        biometricVerifiedBy: input.biometricVerifiedBy,
        previousRentalsCount: input.previousRentalsCount,
        reniecVerified: input.reniecVerified ?? null,
        reniecVerifiedBy: input.reniecVerifiedBy ?? null,
        reniecVerifiedAt: input.reniecVerifiedAt ?? null,
        reniecExceptionReason: input.reniecExceptionReason ?? null,
        reniecExceptionApprovedBy: input.reniecExceptionApprovedBy ?? null,
        identityMode: input.identityMode ?? null,
        reniecVerifierName: input.reniecVerifierName ?? null,
        reniecResult: input.reniecResult ?? null,
        backgroundCheckReviewed: input.backgroundCheckReviewed ?? null,
        requestedAttendanceAt: input.requestedAttendanceAt ?? null,
        scheduleReasonCode: input.scheduleReasonCode ?? null,
        notaryScheduleSnapshot: input.notaryScheduleSnapshot ?? null,
        nextAvailableSlotAt: input.nextAvailableSlotAt ?? null,
      },
      update: {
        policyVersion: input.policyVersion,
        result: input.result,
        reason: input.reason,
        // Una re-evaluacion invalida cualquier aprobacion anterior.
        approvedBy: input.approvedBy ?? null,
        justification: input.justification ?? null,
        biometricVerified: input.biometricVerified ?? false,
        biometricVerifiedBy: input.biometricVerifiedBy ?? null,
        previousRentalsCount: input.previousRentalsCount,
        reniecVerified: input.reniecVerified ?? null,
        reniecVerifiedBy: input.reniecVerifiedBy ?? null,
        reniecVerifiedAt: input.reniecVerifiedAt ?? null,
        reniecExceptionReason: input.reniecExceptionReason ?? null,
        reniecExceptionApprovedBy: input.reniecExceptionApprovedBy ?? null,
        identityMode: input.identityMode ?? null,
        reniecVerifierName: input.reniecVerifierName ?? null,
        reniecResult: input.reniecResult ?? null,
        backgroundCheckReviewed: input.backgroundCheckReviewed ?? null,
        requestedAttendanceAt: input.requestedAttendanceAt ?? null,
        scheduleReasonCode: input.scheduleReasonCode ?? null,
        notaryScheduleSnapshot: input.notaryScheduleSnapshot ?? null,
        nextAvailableSlotAt: input.nextAvailableSlotAt ?? null,
      },
    });
  }

  async approveNotaryException(
    input: ApproveNotaryExceptionInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    // Russbel 22-oct-2026: la aprobacion NO reescribe el tipo (THIRD_PATH_ELIGIBLE o MANUAL_REVIEW): solo anota quien y por que.
    // La evaluacion siempre existe (se persiste en evaluate-notary aunque requiera aprobacion; el handler lo exige).
    await client.notaryEvaluation.update({
      where: { rentalId: input.id },
      data: {
        approvedBy: input.approvedBy,
        justification: input.justification,
      },
    });
  }

  async formalizeContractAndDeposit(
    input: FormalizeContractInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;

    await client.rentalContract.upsert({
      where: { rentalId: input.rentalId },
      create: {
        rentalId: input.rentalId,
        templateId: input.templateId ?? undefined,
        documentRef: input.documentRef,
        status: 'SIGNED',
        signedAt: new Date(),
        signatureData: input.signatureData ?? null,
        contractVariant: input.contractVariant ?? null,
        depositRequired: input.depositRequired,
        fingerprintTaken: input.fingerprintTaken ?? false,
        fingerprintMarkedBy: input.fingerprintMarkedBy ?? null,
        fingerprintMarkedAt: input.fingerprintMarkedAt ?? null,
        formalizedBy: input.updatedBy ?? null,
        // Sin garantia el credito de reserva no tiene a que aplicarse: se guarda aqui como saldo a favor.
        reservationCreditExcess: new Prisma.Decimal(input.depositRequired ? '0' : input.reservationCreditExcess),
      },
      update: {
        templateId: input.templateId ?? undefined,
        documentRef: input.documentRef,
        status: 'SIGNED',
        signedAt: new Date(),
        signatureData: input.signatureData ?? null,
        contractVariant: input.contractVariant ?? null,
        depositRequired: input.depositRequired,
        fingerprintTaken: input.fingerprintTaken ?? false,
        fingerprintMarkedBy: input.fingerprintMarkedBy ?? null,
        fingerprintMarkedAt: input.fingerprintMarkedAt ?? null,
        formalizedBy: input.updatedBy ?? null,
        // Sin garantia el credito de reserva no tiene a que aplicarse: se guarda aqui como saldo a favor.
        reservationCreditExcess: new Prisma.Decimal(input.depositRequired ? '0' : input.reservationCreditExcess),
      },
    });

    // DEC-ALQ-COMPANY-DRIVER-004: con conductor de la empresa no se crea garantia,
    // pero SÍ se registra el pago del alquiler y la línea SERVICIO_CONDUCTOR (H-P1 / H-P1b).
    if (input.depositRequired) {
      // Decision 8 (22-oct-2026): comprobante del cobro (solo si hubo cobro; si la reserva cubre toda la garantia no hay pago).
      const payment = input.payment;
      const paymentData = payment
        ? {
            paymentAmount: new Prisma.Decimal(payment.amount),
            paymentMethod: payment.method,
            paymentOperationNumber: payment.operationNumber?.trim() || null,
            payerName: payment.payerName.trim(),
            payerDocumentNumber: payment.payerDocumentNumber?.trim() || null,
            payerIsExternalAgent: payment.payerIsExternalAgent,
            externalAgentVerifiedBy: payment.externalAgentVerifiedBy ?? null,
            paymentVoucherDocumentId: payment.voucherDocumentId ?? null,
            paymentRegisteredBy: payment.registeredBy,
            paymentSplit: payment.split ? (payment.split as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
            destinationBankAccountId: payment.destinationBankAccountId ?? null,
            destinationBankName: payment.destinationBankName?.trim() || null,
            destinationAccountNumber: payment.destinationAccountNumber?.trim() || null,
          }
        : {};

      await client.rentalDeposit.upsert({
        where: { rentalId: input.rentalId },
        create: {
          rentalId: input.rentalId,
          originalAmount: new Prisma.Decimal(input.depositAmount),
          currency: input.currency,
          reservationCreditAmount: new Prisma.Decimal(input.reservationCreditAmount),
          reservationCreditExcess: new Prisma.Decimal(input.reservationCreditExcess),
          status: 'HELD',
          ...paymentData,
        },
        update: {
          originalAmount: new Prisma.Decimal(input.depositAmount),
          currency: input.currency,
          reservationCreditAmount: new Prisma.Decimal(input.reservationCreditAmount),
          reservationCreditExcess: new Prisma.Decimal(input.reservationCreditExcess),
          status: 'HELD',
          ...paymentData,
        },
      });
    }

    // H-P1b (10-dic-2026): persiste línea detallada SERVICIO_CONDUCTOR si corresponde.
    if (input.companyDriverServiceLine) {
      const line = input.companyDriverServiceLine;
      await client.rentalChargeLine.upsert({
        where: { rentalId_concept: { rentalId: input.rentalId, concept: line.concept } },
        create: {
          rentalId: input.rentalId,
          concept: line.concept,
          dailyRate: new Prisma.Decimal(line.dailyRate),
          days: line.days,
          subtotal: new Prisma.Decimal(line.subtotal),
          currency: line.currency ?? 'PEN',
          registeredBy: line.registeredBy,
          updatedBy: line.registeredBy,
          notes: line.notes ?? null,
        },
        update: {
          dailyRate: new Prisma.Decimal(line.dailyRate),
          days: line.days,
          subtotal: new Prisma.Decimal(line.subtotal),
          currency: line.currency ?? 'PEN',
          updatedBy: line.registeredBy,
          notes: line.notes ?? null,
        },
      });
    }

    // H-P1: el pago del alquiler se registra siempre (con o sin garantía) de forma idempotente.
    if (input.rentPayment) {
      const trimmedOp = input.rentPayment.operationNumber?.trim() || null;
      const voucherId = input.rentPayment.voucherDocumentId ?? null;
      const duplicateOrClauses: Prisma.RentalPaymentWhereInput[] = [];
      if (voucherId) {
        duplicateOrClauses.push({ voucherDocumentId: voucherId });
      }
      if (trimmedOp) {
        duplicateOrClauses.push({
          operationNumber: trimmedOp,
          amount: new Prisma.Decimal(input.rentPayment.amount),
          method: input.rentPayment.method,
        });
      }
      const existingPayment =
        duplicateOrClauses.length > 0
          ? await client.rentalPayment.findFirst({
              where: {
                rentalId: input.rentalId,
                status: 'PAID',
                OR: duplicateOrClauses,
              },
              select: { id: true },
            })
          : null;

      if (!existingPayment) {
        await client.rentalPayment.create({
          data: {
            rentalId: input.rentalId,
            amount: new Prisma.Decimal(input.rentPayment.amount),
            currency: input.rentPayment.currency ?? 'PEN',
            method: input.rentPayment.method,
            operationNumber: trimmedOp,
            payerName: input.rentPayment.payerName?.trim() || null,
            payerDocumentNumber: input.rentPayment.payerDocumentNumber?.trim() || null,
            destinationBankAccountId: input.rentPayment.destinationBankAccountId ?? null,
            destinationBankName: input.rentPayment.destinationBankName?.trim() || null,
            destinationAccountNumber: input.rentPayment.destinationAccountNumber?.trim() || null,
            voucherDocumentId: voucherId,
            breakdownLines: input.rentPayment.breakdownLines
              ? (input.rentPayment.breakdownLines as unknown as Prisma.InputJsonValue)
              : undefined,
            paymentSplit: input.rentPayment.split ? (input.rentPayment.split as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
            status: 'PAID',
            registeredBy: input.rentPayment.registeredBy,
          },
        });
      }
    }
  }
}
