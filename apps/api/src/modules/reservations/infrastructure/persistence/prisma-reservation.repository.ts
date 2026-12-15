import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { missingCustomerDocumentSlots } from '../../../../common/domain/customer-document-catalog';
import {
  ReservationRepositoryPort,
  ReservationRecord,
  ReservationScope,
  CreateReservationInput,
  ListReservationsFilter,
  CancelReservationInput,
  ReservationCustomerRecord,
  ReservationVehicleRecord,
  RegisterReservationPaymentInput,
  ExtendReservationHoldInput,
  ExtendReservationHoldResult,
} from '../../application/ports/reservation-repository.port';
import {
  InquiryAlreadyHasReservationError,
  ReservationStateConflictError,
  ReservationVersionConflictError,
  VehicleHeldByDraftError,
  VehicleNotAvailableError,
} from '../../domain/reservation-errors';
import {
  computeExtendedHoldExpiry,
  computeInitialHoldExpiry,
  resolveHoldChannel,
  type ReservationHoldChannel,
} from '../../domain/reservation-hold';
import { TERMINAL_RESERVATION_STATUSES } from '../../domain/reservation-status';
import { findFirstVehicleConflict, type VehicleConflict } from '../../../../common/persistence/vehicle-overlap';
import { ReservationWithRelations, toReservationRecord as toRecord, RESERVATION_INCLUDE } from './reservation-record.mapper';

/** Hallazgo critico PR#6 ("IDOR"): where de scope completo, reusado en cada lectura/mutacion puntual. */
function scopeWhere(id: string, scope: ReservationScope) {
  return {
    id,
    organizationId: scope.organizationId,
    operatingCompanyId: scope.operatingCompanyId,
    branchId: scope.branchId,
  };
}

/** 23P01 (exclusion_violation) sobre vehicle_commitments_no_overlap_excl; Prisma lo entrega como error desconocido/raw con el texto de Postgres. */
export function isVehicleCommitmentExclusionViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: string; message?: string; meta?: { code?: string; message?: string } };
  const text = `${candidate.message ?? ''} ${candidate.meta?.message ?? ''}`;
  return (
    candidate.meta?.code === '23P01' ||
    candidate.code === '23P01' ||
    text.includes('vehicle_commitments_no_overlap_excl') ||
    text.includes('23P01')
  );
}

interface ExpiredHoldRow {
  id: string;
  organizationId?: string;
  reservationId?: string;
  vehicleId?: string;
  channel?: string;
  expiresAt?: Date;
}

/**
 * 2026-12-04: elimina bloqueos vencidos, persiste `hold_expired_at` en cada reserva afectada
 * y registra `RESERVATION_HOLD_EXPIRED` en `audit_events` de forma idempotente (sin duplicados).
 */
async function finalizeExpiredHolds(
  client: Prisma.TransactionClient | PrismaService,
  expiredHolds: ExpiredHoldRow[],
  now: Date,
): Promise<number> {
  if (expiredHolds.length === 0) return 0;
  const ids = expiredHolds.map((row) => row.id);
  const deleted = await client.reservationVehicleHold.deleteMany({
    where: { id: { in: ids } },
  });

  for (const hold of expiredHolds) {
    if (!hold.reservationId || !hold.expiresAt) continue;
    let shouldAudit = true;
    if (typeof client.reservation?.updateMany === 'function') {
      const updated = await client.reservation.updateMany({
        where: {
          id: hold.reservationId,
          status: 'DRAFT',
          paymentValidatedAt: null,
          holdExpiredAt: null,
        },
        data: { holdExpiredAt: hold.expiresAt },
      });
      shouldAudit = updated.count > 0;
    }
    if (shouldAudit && hold.organizationId && typeof client.auditEvent?.create === 'function') {
      await client.auditEvent.create({
        data: {
          organizationId: hold.organizationId,
          actorUserId: null,
          entityType: 'reservation',
          entityId: hold.reservationId,
          action: 'RESERVATION_HOLD_EXPIRED',
          changes: {
            vehicleId: hold.vehicleId ?? null,
            holdChannel: hold.channel ?? null,
            holdExpiredAt: hold.expiresAt.toISOString(),
            detectedAt: now.toISOString(),
            reason: 'HOLD_EXPIRED',
          },
        },
      });
    }
  }
  return deleted.count;
}

@Injectable()
export class PrismaReservationRepository implements ReservationRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findCustomerById(id: string): Promise<ReservationCustomerRecord | null> {
    return this.prisma.customer.findUnique({
      where: { id },
      select: { id: true, organizationId: true, operatingCompanyId: true, status: true, nationality: true, documentType: true },
    });
  }

  async findVehicleById(id: string): Promise<ReservationVehicleRecord | null> {
    const row = await this.prisma.vehicle.findUnique({
      where: { id },
      select: { id: true, operatingCompanyId: true, depositMinimum: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      operatingCompanyId: row.operatingCompanyId,
      depositMinimum: row.depositMinimum != null ? Number(row.depositMinimum) : null,
    };
  }

  /**
   * Regla compartida de solape (common/persistence/vehicle-overlap.ts):
   * ocupado si hay un vehicle_commitment ACTIVE|CONSOLIDATED (alquileres,
   * reservas confirmadas) o una reserva no terminal que solape [startAt, endAt).
   */
  async isVehicleAvailable(vehicleId: string, startAt: Date, endAt: Date, excludeReservationId?: string): Promise<boolean> {
    const conflict = await findFirstVehicleConflict(this.prisma, vehicleId, startAt, endAt, {
      excludeReservationId,
    });
    return conflict === null;
  }

  async findVehicleConflict(
    vehicleId: string,
    startAt: Date,
    endAt: Date,
    excludeReservationId?: string,
    now?: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<VehicleConflict | null> {
    return findFirstVehicleConflict(tx ?? this.prisma, vehicleId, startAt, endAt, {
      excludeReservationId,
      now,
    });
  }

  async create(
    input: CreateReservationInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord> {
    const client = tx ?? this.prisma;
    const now = input.now ?? new Date();
    const hasVehicleAndDates = Boolean(input.vehicleId && input.startAt && input.endAt);

    if (hasVehicleAndDates) {
      if (tx && typeof (tx as { $executeRaw?: unknown }).$executeRaw === 'function') {
        await tx.$executeRaw`SELECT id FROM "vehicles" WHERE id = ${input.vehicleId} FOR UPDATE`;
      }
      if (client.vehicleCommitment && client.reservation && typeof client.reservation.findMany === 'function') {
        const conflict = await findFirstVehicleConflict(client, input.vehicleId, input.startAt, input.endAt, { now });
        if (conflict?.source === 'HOLD' && conflict.heldUntil && conflict.holdingReservationId) {
          throw new VehicleHeldByDraftError(conflict.heldUntil, conflict.holdingReservationId);
        }
        if (conflict) {
          throw new VehicleNotAvailableError({ from: conflict.from, to: conflict.to });
        }
      }
    }

    let created: ReservationWithRelations;
    try {
      created = await client.reservation.create({
        data: {
          organizationId: input.organizationId,
          operatingCompanyId: input.operatingCompanyId,
          branchId: input.branchId,
          inquiryId: input.inquiryId,
          customerId: input.customerId,
          vehicleId: input.vehicleId,
          channelMode: input.channelMode,
          canComeToOffice: input.canComeToOffice,
          customerLocation: input.customerLocation,
          startAt: input.startAt,
          endAt: input.endAt,
          requiredPaymentAmount: input.requiredPaymentAmount,
          currency: input.currency,
          paymentPolicyVersion: input.paymentPolicyVersion,
          createdBy: input.createdBy,
          createdByName: input.createdByName,
        },
        include: RESERVATION_INCLUDE,
      });
    } catch (error) {
      // UNIQUE reservations.inquiry_id (revalidacion PR#7): una consulta
      // se convierte a lo sumo una vez - la base gana cualquier carrera.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        /inquiry_?id/i.test(JSON.stringify(error.meta?.target ?? ''))
      ) {
        throw new InquiryAlreadyHasReservationError();
      }
      throw error;
    }

    if (hasVehicleAndDates && client.reservationVehicleHold) {
      const holdChannel = resolveHoldChannel({
        channelMode: input.channelMode,
        canComeToOffice: input.canComeToOffice,
        customerLocation: input.customerLocation,
      });
      const holdExpiresAt = computeInitialHoldExpiry(holdChannel, now);
      // Evita writes innecesarios en tablas pequenas bajo aislamiento Serializable:
      // solo limpia caducados si realmente existen filas vencidas solapadas para este vehiculo.
      if (
        typeof client.reservationVehicleHold.findMany === 'function' &&
        typeof client.reservationVehicleHold.deleteMany === 'function'
      ) {
        const expired = await client.reservationVehicleHold.findMany({
          where: {
            vehicleId: input.vehicleId,
            startsAt: { lt: input.endAt },
            endsAt: { gt: input.startAt },
            expiresAt: { lte: now },
          },
          select: {
            id: true,
            organizationId: true,
            reservationId: true,
            vehicleId: true,
            channel: true,
            expiresAt: true,
          },
        });
        if (expired.length > 0) {
          await finalizeExpiredHolds(client, expired, now);
        }
      }
      const hold = await client.reservationVehicleHold.create({
        data: {
          organizationId: input.organizationId,
          operatingCompanyId: input.operatingCompanyId,
          reservationId: created.id,
          vehicleId: input.vehicleId,
          startsAt: input.startAt,
          endsAt: input.endAt,
          channel: holdChannel,
          expiresAt: holdExpiresAt,
          createdAt: now,
        },
      });
      return toRecord({ ...created, vehicleHold: hold });
    }

    return toRecord(created);
  }

  async findById(
    id: string,
    scope: ReservationScope,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord | null> {
    const client = tx ?? this.prisma;
    const row: ReservationWithRelations | null = await client.reservation.findFirst({
      where: scopeWhere(id, scope),
      include: RESERVATION_INCLUDE,
    });
    return row ? toRecord(row) : null;
  }

  async list(filter: ListReservationsFilter): Promise<ReservationRecord[]> {
    const rows: ReservationWithRelations[] = await this.prisma.reservation.findMany({
      where: {
        organizationId: filter.organizationId,
        operatingCompanyId: filter.operatingCompanyId,
        branchId: filter.branchId,
        status: filter.status,
        ...(filter.createdBy ? { createdBy: filter.createdBy } : {}),
      },
      include: RESERVATION_INCLUDE,
      // Hallazgo medio "listado sin paginacion": cursor estable
      // (createdAt DESC, id DESC como desempate) + limite maximo, en vez
      // de traer la tabla completa.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
      ...(filter.cursor
        ? {
            cursor: { id: filter.cursor.id },
            skip: 1,
          }
        : {}),
    });
    return rows.map(toRecord);
  }

  async registerPayment(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    payment: RegisterReservationPaymentInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord> {
    const client = tx ?? this.prisma;
    // T5 regla 5: al registrar pago, el borrador ya bloquea como reserva pagada (comportamiento actual);
    // se libera el bloqueo temporal suave si existia.
    if (client.reservationVehicleHold && typeof client.reservationVehicleHold.findUnique === 'function') {
      const existingHold = await client.reservationVehicleHold.findUnique({
        where: { reservationId: id },
        select: { id: true },
      });
      if (existingHold) {
        await client.reservationVehicleHold.deleteMany({ where: { id: existingHold.id } });
      }
    }
    return this.bumpVersion(
      id,
      scope,
      expectedVersion,
      {
        paymentValidatedAt: new Date(),
        paymentAmount: new Prisma.Decimal(payment.amount),
        paymentMethod: payment.method,
        paymentOperationNumber: payment.operationNumber?.trim() || null,
        payerName: payment.payerName.trim(),
        paymentVoucherDocumentId: payment.voucherDocumentId ?? null,
        paymentRegisteredBy: payment.registeredBy,
      },
      tx,
    );
  }

  async registerDocuments(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord> {
    return this.bumpVersion(id, scope, expectedVersion, { documentsCompletedAt: new Date() }, tx);
  }

  async incrementVersion(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord> {
    return this.bumpVersion(id, scope, expectedVersion, {}, tx);
  }

  private async bumpVersion(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    data: Prisma.ReservationUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<ReservationRecord> {
    const client = tx ?? this.prisma;
    const result = await client.reservation.updateMany({
      where: { ...scopeWhere(id, scope), version: expectedVersion },
      data: { ...data, version: { increment: 1 } },
    });
    if (result.count === 0) {
      throw new ReservationVersionConflictError();
    }
    const updated: ReservationWithRelations = await client.reservation.findFirstOrThrow({
      where: scopeWhere(id, scope),
      include: RESERVATION_INCLUDE,
    });
    return toRecord(updated);
  }

  /**
   * TDD-RES-001.md seccion 10.1 - transaccion atomica unica: re-verifica
   * ambos requisitos dentro de la propia transaccion (no confia solo en
   * la lectura previa del handler, por seguridad frente a condiciones de
   * carrera), y solicita el vehicle_commitment consolidado en el mismo
   * paso.
   *
   * Hallazgo critico PR#6 ("cambio de estado y auditoria no son
   * atomicos"): `tx` ahora es OBLIGATORIO (lo abre el handler via
   * TransactionManagerPort.run con isolationLevel Serializable) en vez
   * de que este metodo abra su propia transaccion - asi la escritura de
   * auditoria del handler puede ejecutarse dentro del mismo `tx`,
   * despues de este metodo, sin una segunda transaccion separada.
   */
  async confirm(
    id: string,
    scope: ReservationScope,
    expectedVersion: number,
    tx: Prisma.TransactionClient,
  ): Promise<ReservationRecord> {
    const reservation = await tx.reservation.findFirst({
      where: scopeWhere(id, scope),
      include: { customer: true, documents: true },
    });
    if (!reservation || reservation.version !== expectedVersion) {
      throw new ReservationVersionConflictError();
    }
    const docsCompletedInPlace =
      reservation.documentsCompletedAt != null ||
      (Array.isArray(reservation.documents) &&
        missingCustomerDocumentSlots(
          reservation.customer?.nationality,
          reservation.documents.map((d) => d.documentType),
          reservation.customer?.documentType,
        ).length === 0);
    if (!reservation.paymentValidatedAt || !docsCompletedInPlace) {
      // El handler ya valida esto antes de llegar aqui; esta es la
      // re-verificacion de seguridad dentro de la transaccion.
      throw new ReservationVersionConflictError();
    }

    const now = new Date();
    // T5 (punto tecnico obligatorio): dentro de la transaccion Serializable, limpia
    // bloqueos temporales caducados del mismo vehiculo y fechas (y consume el propio)
    // solo si existen filas que eliminar, evitando escrituras innecesarias bajo SSI.
    let ownHoldIdsToDelete: string[] = [];
    if (tx.reservationVehicleHold && typeof tx.reservationVehicleHold.findMany === 'function') {
      const candidateHolds = await tx.reservationVehicleHold.findMany({
        where: {
          OR: [
            { reservationId: reservation.id },
            {
              vehicleId: reservation.vehicleId,
              startsAt: { lt: reservation.endAt },
              endsAt: { gt: reservation.startAt },
              expiresAt: { lte: now },
            },
          ],
        },
        select: {
          id: true,
          organizationId: true,
          reservationId: true,
          vehicleId: true,
          channel: true,
          expiresAt: true,
        },
      });
      const expiredHoldsToFinalize = candidateHolds.filter(
        (h) => h.reservationId !== reservation.id && h.expiresAt.getTime() <= now.getTime(),
      );
      ownHoldIdsToDelete = candidateHolds
        .filter((h) => h.reservationId === reservation.id)
        .map((h) => h.id);

      if (expiredHoldsToFinalize.length > 0) {
        await finalizeExpiredHolds(tx, expiredHoldsToFinalize, now);
      }
    }

    const overlapping = await findFirstVehicleConflict(tx, reservation.vehicleId, reservation.startAt, reservation.endAt, {
      excludeReservationId: reservation.id,
      now,
    });
    if (overlapping?.source === 'HOLD' && overlapping.heldUntil && overlapping.holdingReservationId) {
      throw new VehicleHeldByDraftError(overlapping.heldUntil, overlapping.holdingReservationId);
    }
    if (overlapping) {
      throw new VehicleNotAvailableError({ from: overlapping.from, to: overlapping.to });
    }

    // T5 regla 4: el bloqueo temporal de la reserva confirmada se consume en la misma transaccion
    // que crea el VehicleCommitment.
    if (tx.reservationVehicleHold && ownHoldIdsToDelete.length > 0) {
      await tx.reservationVehicleHold.deleteMany({ where: { id: { in: ownHoldIdsToDelete } } });
    }

    try {
      await tx.vehicleCommitment.create({
        data: {
          organizationId: scope.organizationId,
          vehicleId: reservation.vehicleId,
          sourceType: 'RESERVATION',
          sourceId: reservation.id,
          status: 'CONSOLIDATED',
          startsAt: reservation.startAt,
          endsAt: reservation.endAt,
        },
      });
    } catch (error) {
      // PEND-07: ultima linea de defensa - la exclusion de rango de BD (vehicle_commitments_no_overlap_excl, 23P01)
      // rechazo la fila porque otra confirmacion concurrente gano la carrera. Mismo 409 que la comprobacion previa.
      if (isVehicleCommitmentExclusionViolation(error)) {
        throw new VehicleNotAvailableError();
      }
      throw error;
    }

    // Hallazgo CRITICO de revision de seguimiento de PR#6 (d442508,
    // "cancelacion vulnerable a carrera TOCTOU"): el mismo patron
    // (leer version, mutar sin volver a filtrar por version) tambien
    // afectaba a este metodo - se reemplaza el `update({ where: { id } })`
    // ciego por un `updateMany` cuyo `where` exige la MISMA version que
    // se acaba de verificar. Si otra transaccion concurrente ya
    // modifico la fila entre la lectura de arriba y este punto (aunque
    // aqui corra dentro de un tx Serializable, ver comentario de
    // ConfirmReservationHandler), `count` da 0 y se lanza el conflicto
    // de version en vez de sobreescribir en silencio.
    const confirmedAt = new Date();
    const result = await tx.reservation.updateMany({
      where: { ...scopeWhere(id, scope), version: expectedVersion },
      data: {
        status: 'CONFIRMED',
        confirmedAt,
        ...(reservation.documentsCompletedAt == null ? { documentsCompletedAt: confirmedAt } : {}),
        version: { increment: 1 },
      },
    });
    if (result.count !== 1) {
      throw new ReservationVersionConflictError();
    }

    // A2 (H10): la consulta vinculada pasa a CONVERTIDA recién cuando la reserva se confirma (no mientras sigue en Borrador).
    if (reservation.inquiryId && tx.inquiry && typeof tx.inquiry.updateMany === 'function') {
      const convertedInquiry = await tx.inquiry.updateMany({
        where: { id: reservation.inquiryId, status: { in: ['COTIZADA', 'REGISTRADA'] } },
        data: { status: 'CONVERTIDA', version: { increment: 1 } },
      });
      if (convertedInquiry.count > 0 && tx.interaction && typeof tx.interaction.create === 'function') {
        const inquiryRow = await tx.inquiry.findUnique({
          where: { id: reservation.inquiryId },
          select: { channel: true },
        });
        await tx.interaction.create({
          data: {
            inquiryId: reservation.inquiryId,
            channel: inquiryRow?.channel ?? 'WHATSAPP',
            outcome: 'CONVERTIDA_A_RESERVA',
            note: `Reserva confirmada (${reservation.id})`,
          },
        });
      }
    }

    const updated: ReservationWithRelations = await tx.reservation.findFirstOrThrow({
      where: scopeWhere(id, scope),
      include: RESERVATION_INCLUDE,
    });
    return toRecord(updated);
  }

  /**
   * Hallazgo critico PR#6 (original): `tx` obligatorio, mismo motivo que
   * `confirm` (ver comentario arriba).
   *
   * Hallazgo CRITICO de revision de seguimiento de PR#6 (d442508,
   * "cancelacion vulnerable a carrera TOCTOU / perdida de concurrencia
   * optimista"): la version anterior leia la fila con `findFirst`,
   * comparaba `version` a mano, y despues ejecutaba
   * `reservation.update({ where: { id } })` SIN version ni scope en el
   * where - dos solicitudes concurrentes con el mismo `If-Match` podian
   * pasar ambas la lectura (todavia no habia commit de ninguna) y
   * ambas ejecutar el update, duplicando el efecto (doble liberacion de
   * commitment, version incrementada dos veces por dos requests que
   * creian estar actuando sobre la misma version). Se reemplaza por un
   * `updateMany` atomico cuyo `where` exige scope + version esperada +
   * que el estado NO sea ya terminal - la base de datos decide en una
   * sola sentencia si la fila sigue siendo la que el cliente cree que
   * es, sin depender del nivel de aislamiento de la transaccion.
   */
  async cancel(input: CancelReservationInput, tx: Prisma.TransactionClient): Promise<ReservationRecord> {
    const reservation = await tx.reservation.findFirst({ where: scopeWhere(input.id, input) });
    if (!reservation) {
      throw new ReservationVersionConflictError();
    }

    if (reservation.status === 'CONFIRMED') {
      await tx.vehicleCommitment.updateMany({
        where: { sourceType: 'RESERVATION', sourceId: reservation.id, status: { in: ['ACTIVE', 'CONSOLIDATED'] } },
        data: { status: 'RELEASED' },
      });
    }
    // T5 regla 4: cancelar libera de inmediato el bloqueo temporal del borrador si existia.
    if (tx.reservationVehicleHold && typeof tx.reservationVehicleHold.findUnique === 'function') {
      const existingHold = await tx.reservationVehicleHold.findUnique({
        where: { reservationId: reservation.id },
        select: { id: true },
      });
      if (existingHold) {
        await tx.reservationVehicleHold.deleteMany({ where: { id: existingHold.id } });
      }
    }

    const result = await tx.reservation.updateMany({
      where: {
        ...scopeWhere(input.id, input),
        version: input.expectedVersion,
        status: { notIn: Array.from(TERMINAL_RESERVATION_STATUSES) },
      },
      data: { status: 'CANCELLED', version: { increment: 1 } },
    });
    if (result.count !== 1) {
      throw new ReservationVersionConflictError();
    }

    const updated: ReservationWithRelations = await tx.reservation.findFirstOrThrow({
      where: scopeWhere(input.id, input),
      include: RESERVATION_INCLUDE,
    });
    return toRecord(updated);
  }

  async cancelOriginInquiry(
    inquiryId: string,
    reason: string,
    scope: ReservationScope,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const result = await tx.inquiry.updateMany({
      where: {
        id: inquiryId,
        organizationId: scope.organizationId,
        operatingCompanyId: scope.operatingCompanyId,
        branchId: scope.branchId,
        status: 'CONVERTIDA',
      },
      data: {
        status: 'CANCELADA',
        closedReason: reason,
        version: { increment: 1 },
      },
    });
    if (result.count === 1) {
      const inquiry = await tx.inquiry.findUnique({
        where: { id: inquiryId },
        select: { channel: true },
      });
      await tx.interaction.create({
        data: {
          inquiryId,
          channel: inquiry?.channel ?? 'WEB',
          outcome: 'CANCELADA',
          note: reason,
        },
      });
      return true;
    }
    return false;
  }

  async extendHold(
    input: ExtendReservationHoldInput,
    tx: Prisma.TransactionClient,
  ): Promise<ExtendReservationHoldResult> {
    const now = input.now ?? new Date();
    const reservation = await tx.reservation.findFirst({
      where: scopeWhere(input.id, input),
      include: RESERVATION_INCLUDE,
    });
    if (!reservation) {
      throw new ReservationVersionConflictError();
    }
    if (reservation.status !== 'DRAFT') {
      throw new ReservationStateConflictError('ampliar el bloqueo temporal de', reservation.status);
    }

    const hold = reservation.vehicleHold;
    if (!hold || hold.expiresAt.getTime() <= now.getTime()) {
      throw new ReservationStateConflictError(
        'ampliar un bloqueo temporal inexistente o vencido de',
        reservation.status,
      );
    }

    const channel = hold.channel as ReservationHoldChannel;
    const { newExpiresAt, appliedMinutes } = computeExtendedHoldExpiry({
      channel,
      holdCreatedAt: hold.createdAt,
      currentExpiresAt: hold.expiresAt,
      additionalMinutes: input.additionalMinutes,
    });

    const updatedHold = await tx.reservationVehicleHold.update({
      where: { id: hold.id },
      data: {
        expiresAt: newExpiresAt,
        extendedCount: { increment: 1 },
      },
    });

    return {
      reservation: toRecord({ ...reservation, vehicleHold: updatedHold }),
      previousExpiresAt: hold.expiresAt,
      newExpiresAt: updatedHold.expiresAt,
      appliedMinutes,
      extendedCount: updatedHold.extendedCount,
      holdChannel: channel,
    };
  }

  async purgeExpiredHolds(now: Date = new Date()): Promise<number> {
    if (typeof this.prisma.reservationVehicleHold?.findMany !== 'function') {
      const result = await this.prisma.reservationVehicleHold.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      return result.count;
    }
    const run = async (client: Prisma.TransactionClient | PrismaService): Promise<number> => {
      const expired = await client.reservationVehicleHold.findMany({
        where: { expiresAt: { lte: now } },
        select: {
          id: true,
          organizationId: true,
          reservationId: true,
          vehicleId: true,
          channel: true,
          expiresAt: true,
        },
      });
      return finalizeExpiredHolds(client, expired, now);
    };
    if (typeof this.prisma.$transaction === 'function') {
      return this.prisma.$transaction((tx) => run(tx));
    }
    return run(this.prisma);
  }

  async expireHoldIfDue(id: string, scope: ReservationScope, now: Date = new Date()): Promise<Date | null> {
    if (typeof this.prisma.reservationVehicleHold?.findUnique !== 'function') {
      return null;
    }
    const hold = await this.prisma.reservationVehicleHold.findUnique({
      where: { reservationId: id },
      select: {
        id: true,
        organizationId: true,
        operatingCompanyId: true,
        reservationId: true,
        vehicleId: true,
        channel: true,
        expiresAt: true,
      },
    });
    if (
      !hold ||
      hold.organizationId !== scope.organizationId ||
      hold.operatingCompanyId !== scope.operatingCompanyId ||
      hold.expiresAt.getTime() > now.getTime()
    ) {
      return null;
    }
    if (typeof this.prisma.$transaction === 'function') {
      await this.prisma.$transaction((tx) => finalizeExpiredHolds(tx, [hold], now));
    } else {
      await finalizeExpiredHolds(this.prisma, [hold], now);
    }
    return hold.expiresAt;
  }
}
