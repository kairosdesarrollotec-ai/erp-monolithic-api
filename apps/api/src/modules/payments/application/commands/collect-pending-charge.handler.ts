import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import {
  resolveActorFields,
  type ResolvedActor,
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { PaymentAccessService } from '../services/payment-access.service';
import { formatPendingChargeConcept, roundMoney2 } from '../../domain/pending-charge-rules';
import type { PendingChargeItem } from '../queries/list-pending-charges.handler';
import { CollectPendingChargeCommand } from './collect-pending-charge.command';

/**
 * C5 Ronda 4 (11-dic-2026): registra el cobro de un cargo pendiente (multa de combustible, daños,
 * paralización o saldo tras retención de garantía).
 * Reglas:
 * - Voucher obligatorio para todos los medios de pago, incluido efectivo (422 PAYMENT_PROOF_REQUIRED).
 * - Nº de operación obligatorio para medios distintos de efectivo (422 PAYMENT_PROOF_REQUIRED).
 * - No permite cobrar más del monto pendiente (422 PENDING_CHARGE_OVERPAYMENT).
 * - Idempotente ante reintentos con el mismo voucherDocumentId u operationNumber+method+amount.
 * - Transaccional con bloqueo `FOR UPDATE` sobre la fila del cargo y auditoría en `audit_events`.
 */
@Injectable()
export class CollectPendingChargeHandler {
  constructor(
    private readonly access: PaymentAccessService,
    private readonly prisma: PrismaService,
    @Optional() private readonly auditRepository?: AuditEventRepositoryPort,
    @Optional() private readonly matrixAuth?: MatrixAuthorizationService,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(command: CollectPendingChargeCommand): Promise<PendingChargeItem> {
    const { context, scope } = await this.access.authorizeAny(command, ['REGISTER_ADJUSTMENT', 'APPROVE_REFUND']);

    const trimmedVoucherId = command.voucherDocumentId?.trim() ?? '';
    const trimmedOp = command.operationNumber?.trim() ?? '';
    const missing: string[] = [];
    if (!trimmedVoucherId) missing.push('voucherDocumentId');
    if (command.method !== 'EFECTIVO' && !trimmedOp) missing.push('operationNumber');
    if (missing.length > 0) {
      throw new UnprocessableEntityException({
        code: 'PAYMENT_PROOF_REQUIRED',
        detail:
          missing.includes('voucherDocumentId') && missing.includes('operationNumber')
            ? 'Adjunta el voucher de pago e indica el número de operación antes de registrar el cobro.'
            : missing.includes('voucherDocumentId')
              ? 'El voucher de pago es obligatorio para registrar el cobro (incluso en efectivo).'
              : 'Indica el número de operación para este medio de pago.',
        missing,
        retryable: false,
      });
    }

    const canViewActors = this.matrixAuth
      ? await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'AUDIT', 'VIEW_ACTORS', {
          companyId: context.companyId,
          branchId: context.branchId,
        })
      : false;

    const resolvedCollector = this.nameResolver
      ? typeof this.nameResolver.resolveActor === 'function'
        ? await this.nameResolver.resolveActor(command.firebaseUid, scope.companyId)
        : { correo: null, nombre: (await this.nameResolver.resolveName(command.firebaseUid, scope.companyId)) ?? UNKNOWN_ACTOR_LABEL }
      : null;
    const actorName = resolvedCollector?.nombre ?? null;

    return this.prisma.$transaction(async (tx) => {
      if (typeof (tx as { $executeRaw?: unknown }).$executeRaw === 'function') {
        await tx.$executeRaw`SELECT 1 FROM "return_pending_charges" WHERE "id" = ${command.chargeId} FOR UPDATE`;
      }

      const existing = await tx.returnPendingCharge.findFirst({
        where: {
          id: command.chargeId,
          organizationId: scope.organizationId,
          operatingCompanyId: scope.companyId,
          ...(scope.branchId ? { branchId: scope.branchId } : {}),
        },
        include: {
          customer: { select: { fullName: true } },
          rental: { select: { vehicle: { select: { plate: true } } } },
        },
      });

      if (!existing) {
        throw new NotFoundException({
          code: 'PENDING_CHARGE_NOT_FOUND',
          detail: 'No encontramos el cargo pendiente en esta empresa y sede.',
        });
      }

      const totalAmount = roundMoney2(Number(existing.amount));
      const alreadyPaid = roundMoney2(Number(existing.paidAmount ?? 0));
      const remaining = roundMoney2(Math.max(0, totalAmount - alreadyPaid));
      const requestedAmount = command.amount !== undefined ? roundMoney2(command.amount) : remaining;

      // Idempotencia: si ya está PAID y coincide el voucher o la operación+método+monto, devolver sin error ni duplicado.
      if (existing.status === 'PAID') {
        const sameVoucher = existing.voucherDocumentId && existing.voucherDocumentId === trimmedVoucherId;
        const sameOperation =
          trimmedOp.length > 0 &&
          existing.paymentOperationNumber === trimmedOp &&
          existing.paymentMethod === command.method &&
          Math.abs(alreadyPaid - requestedAmount) < 0.005;

        if (sameVoucher || sameOperation) {
          const doc = existing.voucherDocumentId
            ? await tx.rentalDocument.findUnique({
                where: { id: existing.voucherDocumentId },
                select: { objectUrl: true },
              })
            : null;
          const actorsMap = await this.resolveChargeActors(existing, scope.companyId, canViewActors, resolvedCollector, command.firebaseUid);
          return this.toResponseItem(existing, doc?.objectUrl ?? null, canViewActors, actorsMap);
        }

        throw new ConflictException({
          code: 'PENDING_CHARGE_ALREADY_PAID',
          detail: 'Este cargo pendiente ya fue cobrado anteriormente.',
          retryable: false,
        });
      }

      if (!(requestedAmount > 0)) {
        throw new UnprocessableEntityException({
          code: 'INVALID_COLLECTION_AMOUNT',
          detail: 'El monto a cobrar debe ser mayor a cero.',
          retryable: false,
        });
      }

      if (requestedAmount - remaining > 0.005) {
        throw new UnprocessableEntityException({
          code: 'PENDING_CHARGE_OVERPAYMENT',
          detail: `No se puede cobrar más del monto pendiente (saldo pendiente: ${existing.currency === 'USD' ? 'US$' : 'S/'} ${remaining.toFixed(2)}).`,
          retryable: false,
        });
      }

      // Verificar que el voucher subido pertenezca al alquiler del cargo.
      const voucherDoc = await tx.rentalDocument.findFirst({
        where: { id: trimmedVoucherId, rentalId: existing.rentalId },
        select: { id: true, objectUrl: true },
      });
      if (!voucherDoc) {
        throw new UnprocessableEntityException({
          code: 'PAYMENT_VOUCHER_NOT_FOUND',
          detail: 'El comprobante de pago (voucher) no existe en el expediente del alquiler. Súbelo de nuevo e intenta otra vez.',
          retryable: false,
        });
      }

      const nextPaidAmount = roundMoney2(alreadyPaid + requestedAmount);
      const nextStatus = totalAmount - nextPaidAmount <= 0.005 ? 'PAID' : 'PENDING';
      const now = new Date();
      const resolvedPayerName = command.payerName?.trim() || existing.customer?.fullName || null;

      const updated = await tx.returnPendingCharge.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          paidAmount: new Prisma.Decimal(nextPaidAmount.toFixed(2)),
          paymentMethod: command.method,
          paymentOperationNumber: trimmedOp || null,
          payerName: resolvedPayerName,
          payerDocumentNumber: command.payerDocumentNumber?.trim() || null,
          voucherDocumentId: voucherDoc.id,
          paidAt: now,
          paidBy: command.firebaseUid,
          paidByName: actorName,
        },
        include: {
          customer: { select: { fullName: true } },
          rental: { select: { vehicle: { select: { plate: true } } } },
        },
      });

      if (this.auditRepository && typeof this.auditRepository.recordPaymentEvent === 'function') {
        await this.auditRepository.recordPaymentEvent(
          {
            organizationId: scope.organizationId,
            actorUserId: command.firebaseUid,
            depositId: updated.id,
            action: 'PENDING_CHARGE_COLLECTED',
            changes: {
              pendingChargeId: updated.id,
              returnId: updated.returnId,
              rentalId: updated.rentalId,
              concept: updated.concept,
              amountCollected: requestedAmount,
              totalPaid: nextPaidAmount,
              currency: updated.currency,
              method: command.method,
              operationNumber: trimmedOp || null,
              voucherDocumentId: voucherDoc.id,
              status: nextStatus,
            },
          },
          tx,
        );
      }

      const actorsMap = await this.resolveChargeActors(updated, scope.companyId, canViewActors, resolvedCollector, command.firebaseUid);
      return this.toResponseItem(updated, voucherDoc.objectUrl, canViewActors, actorsMap);
    });
  }

  private async resolveChargeActors(
    row: { createdBy: string; paidBy: string | null },
    companyId: string,
    canViewActors: boolean,
    resolvedCollector: ResolvedActor | null,
    collectorUid: string,
  ): Promise<Map<string, ResolvedActor>> {
    const actorsMap = new Map<string, ResolvedActor>();
    if (!canViewActors) return actorsMap;
    if (resolvedCollector) {
      actorsMap.set(collectorUid, resolvedCollector);
    }
    const uidsToResolve = [row.createdBy, row.paidBy].filter(
      (u): u is string => Boolean(u && !actorsMap.has(u)),
    );
    if (this.nameResolver && uidsToResolve.length > 0) {
      const fetched =
        typeof this.nameResolver.resolveActors === 'function'
          ? await this.nameResolver.resolveActors(uidsToResolve, companyId)
          : new Map(
              Array.from((await this.nameResolver.resolveNames(uidsToResolve, companyId)).entries()).map(
                ([uid, nombre]) => [uid, { correo: nombre.includes('@') ? nombre : null, nombre }],
              ),
            );
      for (const [uid, actor] of fetched.entries()) {
        actorsMap.set(uid, actor);
      }
    }
    return actorsMap;
  }

  private toResponseItem(
    row: {
      id: string;
      returnId: string;
      rentalId: string;
      customerId: string;
      concept: string;
      description: string;
      amount: unknown;
      paidAmount: unknown;
      currency: string;
      status: string;
      paymentMethod: string | null;
      paymentOperationNumber: string | null;
      payerName: string | null;
      payerDocumentNumber: string | null;
      paidAt: Date | null;
      paidBy: string | null;
      paidByName: string | null;
      createdBy: string;
      createdAt: Date;
      customer?: { fullName: string } | null;
      rental?: { vehicle?: { plate: string } | null } | null;
    },
    voucherUrl: string | null,
    canViewActors: boolean,
    actorsMap?: ReadonlyMap<string, ResolvedActor>,
  ): PendingChargeItem {
    const monto = roundMoney2(Number(row.amount));
    const montoPagado = roundMoney2(Number(row.paidAmount ?? 0));
    const saldoPendiente = roundMoney2(Math.max(0, monto - montoPagado));
    const createdActor = canViewActors
      ? resolveActorFields({ uid: row.createdBy, actorsMap })
      : null;
    const paidActor = canViewActors
      ? resolveActorFields({ uid: row.paidBy, actorsMap, fallbackName: row.paidByName })
      : null;
    return {
      id: row.id,
      returnId: row.returnId,
      rentalId: row.rentalId,
      customerId: row.customerId,
      clientName: row.customer?.fullName ?? '',
      vehiclePlate: row.rental?.vehicle?.plate ?? null,
      concepto: row.concept,
      conceptoLabel: formatPendingChargeConcept(row.concept),
      descripcion: row.description,
      monto,
      montoPagado,
      saldoPendiente,
      moneda: row.currency,
      estado: row.status,
      createdAt: row.createdAt.toISOString(),
      paymentMethod: row.paymentMethod ?? null,
      operationNumber: row.paymentOperationNumber ?? null,
      payerName: row.payerName ?? null,
      payerDocumentNumber: row.payerDocumentNumber ?? null,
      voucherUrl,
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      ...(canViewActors
        ? {
            registradoPor: row.createdBy
              ? {
                  id: row.createdBy,
                  correo: createdActor?.correo ?? null,
                  nombre: createdActor?.nombre ?? UNKNOWN_ACTOR_LABEL,
                }
              : null,
            registradoEn: row.createdAt.toISOString(),
            cobradoPor: row.paidBy
              ? {
                  id: row.paidBy,
                  correo: paidActor?.correo ?? null,
                  nombre: paidActor?.nombre ?? UNKNOWN_ACTOR_LABEL,
                }
              : null,
            cobradoEn: row.paidAt ? row.paidAt.toISOString() : null,
            paidByEmail: paidActor?.correo ?? null,
            paidByName: paidActor?.nombre ?? null,
          }
        : {}),
    };
  }
}
