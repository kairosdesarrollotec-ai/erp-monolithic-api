import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { PrintRentalContractCommand } from './print-rental-contract.command';

const TRANSIENT_DB_CODES = new Set(['P2024', 'P2028', 'P2034', '40001', '40P01', '57P01', '57P03']);
const MAX_PRINT_ATTEMPTS = 3;

function isTransientPrintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; meta?: { code?: unknown }; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : typeof e.meta?.code === 'string' ? e.meta.code : null;
  if (code && TRANSIENT_DB_CODES.has(code)) return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return /deadlock|serialization|timed out|timeout|connection reset|econnreset|etimedout|can't reach database/i.test(
    msg,
  );
}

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
  private readonly logger = new Logger(PrintRentalContractHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly clock: ClockPort,
  ) {}

  private async runWithTransientRetry<T>(
    rentalId: string,
    branchId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const startedAt = Date.now();
    for (let attempt = 1; attempt <= MAX_PRINT_ATTEMPTS; attempt += 1) {
      try {
        const result = await operation();
        if (attempt > 1) {
          this.logger.log(
            JSON.stringify({
              event: 'contract_print_succeeded_after_retry',
              rentalId,
              branchId,
              attempt,
              durationMs: Date.now() - startedAt,
            }),
          );
        }
        return result;
      } catch (err) {
        if (!isTransientPrintError(err)) {
          throw err;
        }
        const errCode = (err as { code?: string })?.code ?? 'TRANSIENT';
        this.logger.warn(
          JSON.stringify({
            event: 'contract_print_transient_failure',
            rentalId,
            branchId,
            attempt,
            maxAttempts: MAX_PRINT_ATTEMPTS,
            errorCode: errCode,
            durationMs: Date.now() - startedAt,
          }),
        );
        if (attempt >= MAX_PRINT_ATTEMPTS) {
          throw new ServiceUnavailableException({
            code: 'CONTRACT_PRINT_TRANSIENT_ERROR',
            detail:
              'No pudimos asignar el número de contrato por una demora temporal de la base de datos. Intenta de nuevo en unos segundos.',
            retryable: true,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 60 * attempt));
      }
    }
    throw new ServiceUnavailableException({
      code: 'CONTRACT_PRINT_TRANSIENT_ERROR',
      detail: 'No pudimos imprimir el contrato por un error temporal. Intenta de nuevo.',
      retryable: true,
    });
  }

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

    const branchName = rental.branch?.name ?? 'SEDE';

    // C2 Ronda 4 (11-dic-2026): toda la decisión (reimpresión vs asignación / reemisión) se resuelve dentro de
    // una única transacción con bloqueo de fila sobre `rental_contracts` (`FOR UPDATE`) ANTES de incrementar
    // `branch_contract_sequences`. Así: (1) ante concurrencia no se consume un correlativo extra; (2) ante cualquier
    // fallo transitorio Postgres revierte la transacción completa sin dejar saltos; (3) reintentos internos acotados
    // absorben micro-bloqueos o despertares de Cloud SQL.
    return this.runWithTransientRetry(rental.id, context.branchId, () =>
      this.prisma.$transaction(async (tx) => {
        if (typeof (tx as { $executeRaw?: unknown }).$executeRaw === 'function') {
          await tx.$executeRaw`SELECT 1 FROM "rental_contracts" WHERE "id" = ${contract.id} FOR UPDATE`;
        }
        const currentContract =
          typeof (tx.rentalContract as { findUnique?: unknown }).findUnique === 'function'
            ? ((await tx.rentalContract.findUnique({ where: { id: contract.id } })) ?? contract)
            : contract;

        // Reimpresión: ya tiene número vigente asignado (no anulado)
        if (currentContract.correlativeNumber && !currentContract.isVoided) {
          await tx.rentalContract.update({
            where: { id: currentContract.id },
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
              contractId: currentContract.id,
              correlativeNumber: currentContract.correlativeNumber,
              sequenceNumber: currentContract.sequenceNumber,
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
                correlativeNumber: currentContract.correlativeNumber,
                printCount: currentContract.printCount + 1,
                isVoided: currentContract.isVoided,
              },
            },
            tx,
          );

          return {
            rentalId: rental.id,
            internalReference,
            correlativeNumber: currentContract.correlativeNumber,
            sequenceNumber: currentContract.sequenceNumber,
            printType: 'REPRINT' as const,
            watermark: 'Reimpresión',
            isReprint: true,
            templateVersion: 1,
            pageFormat: 'Página X de Y',
            printedAt: now,
            printedBy: command.firebaseUid,
          };
        }

        // Primera impresión o reemisión tras anular (A1/R2): asignación atómica de un NUEVO correlativo sin reutilizar el anulado.
        const isReissueAfterVoid = Boolean(currentContract.isVoided && currentContract.correlativeNumber);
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
              correlativeNumber: currentContract.correlativeNumber!,
              sequenceNumber: currentContract.sequenceNumber ?? null,
              voidReason: currentContract.voidReason ?? null,
              voidedBy: currentContract.voidedBy ?? null,
              voidedAt: currentContract.voidedAt ? currentContract.voidedAt.toISOString() : null,
            }
          : null;
        const rawHistory = (currentContract as unknown as { voidedHistory?: unknown }).voidedHistory;
        const existingHistory = Array.isArray(rawHistory)
          ? (rawHistory as unknown as VoidedContractNumberEntry[])
          : [];
        const nextVoidedHistory = previousVoidedEntry ? [...existingHistory, previousVoidedEntry] : existingHistory;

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
          where: { id: currentContract.id },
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
            contractId: currentContract.id,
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
          rentalId: rental.id,
          internalReference,
          correlativeNumber: updatedContract.correlativeNumber!,
          sequenceNumber: updatedContract.sequenceNumber!,
          printType: (isReissueAfterVoid ? 'REISSUE' : 'FIRST_PRINT') as 'REISSUE' | 'FIRST_PRINT',
          watermark: null,
          isReprint: false,
          ...(previousVoidedEntry ? { reissuedFromCorrelative: previousVoidedEntry.correlativeNumber } : {}),
          templateVersion: 1,
          pageFormat: 'Página X de Y',
          printedAt: now,
          printedBy: command.firebaseUid,
        };
      }),
    );
  }
}
