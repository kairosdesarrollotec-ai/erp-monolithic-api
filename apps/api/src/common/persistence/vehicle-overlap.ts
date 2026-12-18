import type { Prisma } from '@prisma/client';
import { formatLimaDMY } from '../time/lima-time';
import { TERMINAL_RESERVATION_STATUSES } from '../../modules/reservations/domain/reservation-status';

/** Origen del conflicto de disponibilidad de un vehiculo. */
export type VehicleConflictSource = 'COMMITMENT' | 'RESERVATION' | 'HOLD';

export interface VehicleConflict {
  vehicleId: string;
  from: Date;
  to: Date;
  source: VehicleConflictSource;
  /** Solo cuando source === 'HOLD': instante de vencimiento del bloqueo temporal. */
  heldUntil?: Date;
  /** Solo cuando source === 'HOLD': ID de la reserva en borrador que mantiene el bloqueo (sin datos personales). */
  holdingReservationId?: string;
}

/**
 * Margen de preparacion entre dos usos del mismo vehiculo (Russbel 18-dic-2026): la devolucion, la
 * inspeccion y la liberacion toman tiempo, asi que un vehiculo que vuelve a las 10:00 recien puede
 * salir de nuevo a partir de las 12:00. El margen se aplica antes del inicio y despues del fin de
 * cada compromiso, reserva o bloqueo temporal.
 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const VEHICLE_TURNAROUND_BUFFER_MS = 2 * 60 * 60 * 1000;

export interface VehicleOverlapOptions {
  /** Margen de preparacion en ms (default VEHICLE_TURNAROUND_BUFFER_MS). */
  turnaroundBufferMs?: number;
  /**
   * Cotizacion por fecha sin hora (`from` = 00:00 Lima del dia de viaje): no hay margen y los compromisos que
   * terminan durante ese primer dia no bloquean, porque la hora exacta (y el margen) se validan al reservar.
   */
  quoteByDate?: boolean;
  /** Reserva a ignorar (p. ej. al revalidar la propia reserva). */
  excludeReservationId?: string;
  /** Instante de referencia para ignorar bloqueos temporales vencidos (default: new Date()). */
  now?: Date;
}

/** Subconjunto del cliente Prisma (PrismaService o TransactionClient) que usa el helper. */
export type VehicleOverlapClient = Pick<Prisma.TransactionClient, 'vehicleCommitment' | 'reservation'> & {
  reservationVehicleHold?: Pick<Prisma.TransactionClient['reservationVehicleHold'], 'findMany'>;
};

/** Estados de `vehicle_commitments` que bloquean el vehiculo (mismo criterio que ReservationRepository.confirm). */
export const BLOCKING_COMMITMENT_STATUSES = ['ACTIVE', 'CONSOLIDATED'] as const;

/**
 * Regla unica de solape de vehiculo [from, to) con margen de preparacion B
 * (VEHICLE_TURNAROUND_BUFFER_MS): un vehiculo esta ocupado si existe (a) un
 * `vehicle_commitment` ACTIVE|CONSOLIDATED con `startsAt < to + B AND endsAt > from - B`,
 * o (b) una reserva NO terminal con `startAt < to + B AND endAt > from - B`.
 *
 * Consulta en lote (una query por fuente con `vehicleId in [...]`) y devuelve,
 * por vehiculo, el primer conflicto (los compromisos tienen prioridad sobre
 * las reservas). Los vehiculos sin conflicto no aparecen en el mapa.
 */
export async function findVehicleConflicts(
  client: VehicleOverlapClient,
  vehicleIds: readonly string[],
  from: Date,
  to: Date,
  options: VehicleOverlapOptions = {},
): Promise<Map<string, VehicleConflict>> {
  const conflicts = new Map<string, VehicleConflict>();
  if (vehicleIds.length === 0) return conflicts;
  const ids = Array.from(new Set(vehicleIds));
  // Solape con margen: [from - margen, to + margen). Los intervalos reportados no se alteran.
  const quoteByDate = options.quoteByDate === true;
  const buffer = quoteByDate ? 0 : (options.turnaroundBufferMs ?? VEHICLE_TURNAROUND_BUFFER_MS);
  const windowFrom = new Date(from.getTime() + (quoteByDate ? MS_PER_DAY - 1 : 0) - buffer);
  const windowTo = new Date(to.getTime() + buffer);

  const commitments = await client.vehicleCommitment.findMany({
    where: {
      vehicleId: { in: ids },
      status: { in: [...BLOCKING_COMMITMENT_STATUSES] },
      startsAt: { lt: windowTo },
      endsAt: { gt: windowFrom },
      ...(options.excludeReservationId
        ? {
            NOT: {
              sourceType: 'RESERVATION',
              sourceId: options.excludeReservationId,
            },
          }
        : {}),
    },
    select: { vehicleId: true, startsAt: true, endsAt: true },
    orderBy: { startsAt: 'asc' },
  });
  for (const row of commitments) {
    if (!conflicts.has(row.vehicleId)) {
      conflicts.set(row.vehicleId, { vehicleId: row.vehicleId, from: row.startsAt, to: row.endsAt, source: 'COMMITMENT' });
    }
  }

  const pending = ids.filter((id) => !conflicts.has(id));
  if (pending.length === 0) return conflicts;

  const reservations = await client.reservation.findMany({
    where: {
      vehicleId: { in: pending },
      status: { notIn: Array.from(TERMINAL_RESERVATION_STATUSES) },
      startAt: { lt: windowTo },
      endAt: { gt: windowFrom },
      ...(options.excludeReservationId ? { id: { not: options.excludeReservationId } } : {}),
      OR: [
        { status: { not: 'DRAFT' } },
        { paymentAmount: { not: null } },
        { paymentValidatedAt: { not: null } },
        { paymentVoucherDocumentId: { not: null } },
        { documents: { some: { documentType: 'PAYMENT_VOUCHER' } } },
      ],
    },
    select: { vehicleId: true, startAt: true, endAt: true },
    orderBy: { startAt: 'asc' },
  });
  for (const row of reservations) {
    if (!conflicts.has(row.vehicleId)) {
      conflicts.set(row.vehicleId, { vehicleId: row.vehicleId, from: row.startAt, to: row.endAt, source: 'RESERVATION' });
    }
  }

  // T5 (Ola 2): bloqueos suaves temporales vigentes de reservas en DRAFT (expires_at > now).
  // Los bloqueos caducados se ignoran aqui aunque todavia no hayan sido barridos.
  const pendingForHolds = ids.filter((id) => !conflicts.has(id));
  if (pendingForHolds.length > 0 && client.reservationVehicleHold) {
    const now = options.now ?? new Date();
    const holds = await client.reservationVehicleHold.findMany({
      where: {
        vehicleId: { in: pendingForHolds },
        expiresAt: { gt: now },
        startsAt: { lt: windowTo },
        endsAt: { gt: windowFrom },
        ...(options.excludeReservationId ? { reservationId: { not: options.excludeReservationId } } : {}),
        reservation: { status: 'DRAFT' },
      },
      select: {
        vehicleId: true,
        reservationId: true,
        startsAt: true,
        endsAt: true,
        expiresAt: true,
      },
      orderBy: { expiresAt: 'desc' },
    });
    for (const row of holds) {
      if (!conflicts.has(row.vehicleId)) {
        conflicts.set(row.vehicleId, {
          vehicleId: row.vehicleId,
          from: row.startsAt,
          to: row.endsAt,
          source: 'HOLD',
          heldUntil: row.expiresAt,
          holdingReservationId: row.reservationId,
        });
      }
    }
  }
  return conflicts;
}

/** Primer conflicto de un solo vehiculo, o null si esta libre en [from, to). */
export async function findFirstVehicleConflict(
  client: VehicleOverlapClient,
  vehicleId: string,
  from: Date,
  to: Date,
  options: VehicleOverlapOptions = {},
): Promise<VehicleConflict | null> {
  const map = await findVehicleConflicts(client, [vehicleId], from, to, options);
  return map.get(vehicleId) ?? null;
}

/** dd/mm/yyyy en calendario de America/Lima (DEC-TZ-LIMA-001). */
export function formatDateDMY(date: Date): string {
  return formatLimaDMY(date);
}
