import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { PrintRentalContractCommand } from './print-rental-contract.command';

export interface VoidedContractNumberEntry {
  correlativeNumber: string;
  sequenceNumber: number | null;
  voidReason: string | null;
  voidedBy: string | null;
  voidedAt: string | null;
}

export interface PrintRentalContractResult {
  rentalId: string;
  internalReference: string;
  correlativeNumber: string | null;
  sequenceNumber: number | null;
  printType: 'PREVIEW' | 'FIRST_PRINT' | 'REPRINT' | 'REISSUE';
  watermark: string | null;
  isReprint: boolean;
  /** A1: correlativo anulado previo cuando esta emisión corresponde a una reemisión tras anular. */
  reissuedFromCorrelative?: string | null;
  templateVersion: number;
  pageFormat: string;
  printedAt: Date;
  printedBy: string;
}

/**
 * REQ-VR-23 / T8 / Cierre Ola 2 (1-dic-2026): Formato provisional y configurable del correlativo de contrato por sede.
 * Variables de entorno opcionales:
 * - CONTRACT_CORRELATIVE_TEMPLATE (default: "{BRANCH}-{SEQ}", soporta {BRANCH}, {SEQ} y {YEAR})
 * - CONTRACT_CORRELATIVE_PAD (default: 6)
 * - CONTRACT_CORRELATIVE_BRANCH_LEN (default: 4)
 * Pendiente de confirmación final con Fiorella: formato definitivo y si reinicia cada año.
 */
export function formatContractCorrelative(
  branchName: string,
  sequenceNumber: number,
  options?: { template?: string; padLength?: number; branchLength?: number; year?: number },
): string {
  const template = options?.template ?? process.env.CONTRACT_CORRELATIVE_TEMPLATE ?? '{BRANCH}-{SEQ}';
  const parsedPad = Number(process.env.CONTRACT_CORRELATIVE_PAD);
  const padLength =
    options?.padLength ?? (Number.isInteger(parsedPad) && parsedPad > 0 ? parsedPad : 6);
  const parsedBranchLen = Number(process.env.CONTRACT_CORRELATIVE_BRANCH_LEN);
  const branchLength =
    options?.branchLength ?? (Number.isInteger(parsedBranchLen) && parsedBranchLen > 0 ? parsedBranchLen : 4);

  const code =
    (branchName || 'SEDE')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, branchLength) || 'SEDE';
  const seq = String(sequenceNumber).padStart(padLength, '0');
  const year = String(options?.year ?? new Date().getUTCFullYear());

  return template
    .replace(/\{BRANCH\}/g, code)
    .replace(/\{SEQ\}/g, seq)
    .replace(/\{YEAR\}/g, year);
}

@Injectable()
export class PrintRentalContractHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: PrintRentalContractCommand): Promise<PrintRentalContractResult> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'READ', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const rental = await this.prisma.rental.findFirst({
      where: {
        id: command.rentalId,
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
        branchId: context.branchId,
      },
      include: {
        contract: true,
        branch: true,
      },
    });

    if (!rental) {
      throw new NotFoundException('Alquiler no encontrado en la sede.');
    }

    const internalReference = `CONTRATO-${rental.id.slice(0, 8)}`;
    const now = this.clock.now();
    const contract = rental.contract;

    // Vista previa: sin número secuencial, marca "Borrador"
    if (command.preview) {
      if (contract) {
        await this.prisma.contractPrintLog.create({
          data: {
            organizationId: context.organizationId,
            companyId: context.companyId,
            branchId: context.branchId,
            rentalId: rental.id,
            contractId: contract.id,
            correlativeNumber: contract.correlativeNumber,
            sequenceNumber: contract.sequenceNumber,
            printType: 'PREVIEW',
            watermark: 'Borrador',
            printedBy: command.firebaseUid,
            printedAt: now,
          },
        });
      }

      return {
        rentalId: rental.id,
        internalReference,
        correlativeNumber: contract?.correlativeNumber ?? null,
        sequenceNumber: contract?.sequenceNumber ?? null,
        printType: 'PREVIEW',
        watermark: 'Borrador',
        isReprint: false,
        templateVersion: 1,
        pageFormat: 'Página X de Y',
        printedAt: now,
        printedBy: command.firebaseUid,
      };
    }

    if (!contract) {
      throw new ConflictException({
        code: 'CONTRACT_NOT_FOUND',
        detail: 'El alquiler aún no tiene un contrato formalizado para imprimir.',
      });
    }

    // Reimpresión: ya tiene número vigente asignado (no anulado)
    if (contract.correlativeNumber && !contract.isVoided) {
      await this.prisma.$transaction(async (tx) => {
        await tx.rentalContract.update({
          where: { id: contract.id },
          data: {
            printCount: { increment: 1 },
            printedAt: now,
          },
        });

        await tx.contractPrintLog.create({
          data: {
            organizationId: context.organizationId,
            companyId: context.companyId,
            branchId: context.branchId,
            rentalId: rental.id,
            contractId: contract.id,
            correlativeNumber: contract.correlativeNumber,
            sequenceNumber: contract.sequenceNumber,
            printType: 'REPRINT',
            watermark: 'Reimpresión',
            printedBy: command.firebaseUid,
            printedAt: now,
          },
        });

        await this.auditRepository.recordRentalEvent(
          {
            organizationId: context.organizationId,
            actorUserId: command.firebaseUid,
            rentalId: rental.id,
            action: 'CONTRACT_REPRINTED',
            changes: {
              correlativeNumber: contract.correlativeNumber,
              printCount: contract.printCount + 1,
              isVoided: contract.isVoided,
            },
          },
          tx,
        );
      });

      return {
        rentalId: rental.id,
        internalReference,
        correlativeNumber: contract.correlativeNumber,
        sequenceNumber: contract.sequenceNumber,
        printType: 'REPRINT',
        watermark: 'Reimpresión',
        isReprint: true,
        templateVersion: 1,
        pageFormat: 'Página X de Y',
        printedAt: now,
        printedBy: command.firebaseUid,
      };
    }

    // Primera impresión o reemisión tras anular (A1/R2): asignación atómica de un NUEVO correlativo sin reutilizar el anulado.
    const isReissueAfterVoid = Boolean(contract.isVoided && contract.correlativeNumber);
    if (isReissueAfterVoid && (rental.status === 'CLOSED' || rental.status === 'CANCELLED')) {
      throw new ConflictException({
        code: 'RENTAL_STATE_CONFLICT',
        detail: `No se puede reemitir un contrato en un alquiler en estado ${rental.status}.`,
        retryable: false,
      });
    }
    const isRegularizationReissue =
      isReissueAfterVoid && rental.status !== 'PENDING_DELIVERY' && rental.status !== 'CONTRACTING';
    const previousVoidedEntry: VoidedContractNumberEntry | null = isReissueAfterVoid
      ? {
          correlativeNumber: contract.correlativeNumber!,
          sequenceNumber: contract.sequenceNumber ?? null,
          voidReason: contract.voidReason ?? null,
          voidedBy: contract.voidedBy ?? null,
          voidedAt: contract.voidedAt ? contract.voidedAt.toISOString() : null,
        }
      : null;
    const rawHistory = (contract as unknown as { voidedHistory?: unknown }).voidedHistory;
    const existingHistory = Array.isArray(rawHistory)
      ? (rawHistory as unknown as VoidedContractNumberEntry[])
      : [];
    const nextVoidedHistory = previousVoidedEntry ? [...existingHistory, previousVoidedEntry] : existingHistory;

    const branchName = rental.branch?.name ?? 'SEDE';
    const result = await this.prisma.$transaction(async (tx) => {
      // Bloqueo / incremento atómico en PostgreSQL (nunca reutiliza ni reordena correlativos anulados)
      const seq = await tx.$queryRaw<Array<{ last_number: number }>>`
        INSERT INTO "branch_contract_sequences" ("id", "organization_id", "company_id", "branch_id", "last_number", "updated_at")
        VALUES (gen_random_uuid(), ${context.organizationId}, ${context.companyId}, ${context.branchId}, 1, NOW())
        ON CONFLICT ("company_id", "branch_id")
        DO UPDATE SET "last_number" = "branch_contract_sequences"."last_number" + 1, "updated_at" = NOW()
        RETURNING "last_number"
      `;

      const nextNumber = seq[0].last_number;
      const correlativeNumber = formatContractCorrelative(branchName, nextNumber);

      const updatedContract = await tx.rentalContract.update({
        where: { id: contract.id },
        data: {
          correlativeNumber,
          sequenceNumber: nextNumber,
          printedAt: now,
          printCount: 1,
          printedBy: command.firebaseUid,
          ...(isReissueAfterVoid
            ? {
                isVoided: false,
                voidReason: null,
                voidedBy: null,
                voidedAt: null,
                voidedHistory: nextVoidedHistory as unknown as Prisma.InputJsonValue,
              }
            : {}),
        },
      });

      await tx.contractPrintLog.create({
        data: {
          organizationId: context.organizationId,
          companyId: context.companyId,
          branchId: context.branchId,
          rentalId: rental.id,
          contractId: contract.id,
          correlativeNumber,
          sequenceNumber: nextNumber,
          printType: isReissueAfterVoid ? 'REISSUE' : 'FIRST_PRINT',
          watermark: null,
          printedBy: command.firebaseUid,
          printedAt: now,
        },
      });

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: rental.id,
          action: isReissueAfterVoid ? 'CONTRACT_NUMBER_REISSUED' : 'CONTRACT_NUMBER_ASSIGNED',
          changes: {
            correlativeNumber,
            sequenceNumber: nextNumber,
            internalReference,
            branchId: context.branchId,
            ...(previousVoidedEntry
              ? {
                  rentalStatus: rental.status,
                  isRegularization: isRegularizationReissue,
                  previousCorrelativeNumber: previousVoidedEntry.correlativeNumber,
                  previousSequenceNumber: previousVoidedEntry.sequenceNumber,
                  previousVoidReason: previousVoidedEntry.voidReason,
                  previousVoidedBy: previousVoidedEntry.voidedBy,
                  previousVoidedAt: previousVoidedEntry.voidedAt,
                }
              : {}),
          },
        },
        tx,
      );

      return {
        correlativeNumber: updatedContract.correlativeNumber!,
        sequenceNumber: updatedContract.sequenceNumber!,
      };
    });

    return {
      rentalId: rental.id,
      internalReference,
      correlativeNumber: result.correlativeNumber,
      sequenceNumber: result.sequenceNumber,
      printType: isReissueAfterVoid ? 'REISSUE' : 'FIRST_PRINT',
      watermark: null,
      isReprint: false,
      ...(previousVoidedEntry ? { reissuedFromCorrelative: previousVoidedEntry.correlativeNumber } : {}),
      templateVersion: 1,
      pageFormat: 'Página X de Y',
      printedAt: now,
      printedBy: command.firebaseUid,
    };
  }
}
