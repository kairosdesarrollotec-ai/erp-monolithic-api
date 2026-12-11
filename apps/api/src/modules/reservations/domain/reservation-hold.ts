import { ChannelMode, CustomerLocation, isRemoteReservation } from './channel-mode';
import { HoldExtensionLimitExceededError } from './reservation-errors';

export const RESERVATION_HOLD_CHANNELS = ['PRESENCIAL', 'REMOTO'] as const;
export type ReservationHoldChannel = (typeof RESERVATION_HOLD_CHANNELS)[number];

/** T5 (Ola 2): constantes configurables de bloqueo suave para borradores DRAFT. */
export const DEFAULT_HOLD_PRESENCIAL_MINUTES = 30;
export const DEFAULT_HOLD_PRESENCIAL_MAX_TOTAL_MINUTES = 60;
export const DEFAULT_HOLD_REMOTO_MINUTES = 120;
export const DEFAULT_HOLD_EXTENSION_STEP_MINUTES = 30;

const MS_PER_MINUTE = 60_000;

export interface ReservationHoldConfig {
  presencialMinutes: number;
  presencialMaxTotalMinutes: number;
  remotoMinutes: number;
}

function parsePositiveMinutes(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getReservationHoldConfig(env: NodeJS.ProcessEnv = process.env): ReservationHoldConfig {
  const presencialMinutes = parsePositiveMinutes(
    env.RESERVATION_HOLD_PRESENCIAL_MINUTES,
    DEFAULT_HOLD_PRESENCIAL_MINUTES,
  );
  const rawMax = parsePositiveMinutes(
    env.RESERVATION_HOLD_PRESENCIAL_MAX_TOTAL_MINUTES,
    DEFAULT_HOLD_PRESENCIAL_MAX_TOTAL_MINUTES,
  );
  const presencialMaxTotalMinutes = Math.max(rawMax, presencialMinutes);
  const remotoMinutes = parsePositiveMinutes(
    env.RESERVATION_HOLD_REMOTO_MINUTES,
    DEFAULT_HOLD_REMOTO_MINUTES,
  );
  return {
    presencialMinutes,
    presencialMaxTotalMinutes,
    remotoMinutes,
  };
}

/**
 * Determina el canal del bloqueo temporal a partir de los campos existentes de la reserva
 * (`channelMode`, `canComeToOffice`, `customerLocation`) usando la misma regla `isRemoteReservation`.
 * - REMOTO: channelMode === 'VIRTUAL', canComeToOffice === false o customerLocation === 'FUERA_DE_AYACUCHO' (2 h).
 * - PRESENCIAL: cualquier otro caso (incluidos borradores telefonicos que pasan a oficina: 30 min).
 */
export function resolveHoldChannel(params: {
  channelMode: ChannelMode | string;
  canComeToOffice?: boolean | null;
  customerLocation?: CustomerLocation | string | null;
}): ReservationHoldChannel {
  return isRemoteReservation(params) ? 'REMOTO' : 'PRESENCIAL';
}

export function computeInitialHoldExpiry(
  channel: ReservationHoldChannel,
  now: Date,
  config: ReservationHoldConfig = getReservationHoldConfig(),
): Date {
  const minutes = channel === 'REMOTO' ? config.remotoMinutes : config.presencialMinutes;
  return new Date(now.getTime() + minutes * MS_PER_MINUTE);
}

export interface ExtendHoldParams {
  channel: ReservationHoldChannel;
  holdCreatedAt: Date;
  currentExpiresAt: Date;
  additionalMinutes?: number;
  config?: ReservationHoldConfig;
}

/**
 * Calcula la nueva fecha de expiración al ampliar un bloqueo temporal de borrador.
 * - Modalidad REMOTO (2 h): no admite ampliación -> 422 HOLD_EXTENSION_LIMIT_EXCEEDED.
 * - Modalidad PRESENCIAL (30 min): admite ampliaciones hasta un tope acumulado de
 *   `presencialMaxTotalMinutes` (default 60 min) contados desde `holdCreatedAt`.
 */
export function computeExtendedHoldExpiry(params: ExtendHoldParams): {
  newExpiresAt: Date;
  appliedMinutes: number;
  maxAllowedExpiresAt: Date;
} {
  const config = params.config ?? getReservationHoldConfig();
  if (params.channel === 'REMOTO') {
    throw new HoldExtensionLimitExceededError(
      'Las reservas en modalidad remota (2 horas) no admiten ampliación del bloqueo temporal.',
    );
  }

  const requestedMinutes = params.additionalMinutes ?? DEFAULT_HOLD_EXTENSION_STEP_MINUTES;
  const maxAllowedMs = params.holdCreatedAt.getTime() + config.presencialMaxTotalMinutes * MS_PER_MINUTE;
  const candidateMs = params.currentExpiresAt.getTime() + requestedMinutes * MS_PER_MINUTE;

  if (candidateMs > maxAllowedMs) {
    const remainingMinutes = Math.max(0, Math.floor((maxAllowedMs - params.currentExpiresAt.getTime()) / MS_PER_MINUTE));
    throw new HoldExtensionLimitExceededError(
      remainingMinutes > 0
        ? `La ampliación solicitada (${requestedMinutes} min) supera el tope máximo de ${config.presencialMaxTotalMinutes} minutos totales en modalidad presencial (restan ${remainingMinutes} min ampliables).`
        : `El bloqueo temporal ya alcanzó el tope máximo de ${config.presencialMaxTotalMinutes} minutos totales en modalidad presencial.`,
      {
        maxTotalMinutes: config.presencialMaxTotalMinutes,
        remainingExtendableMinutes: remainingMinutes,
      },
    );
  }

  return {
    newExpiresAt: new Date(candidateMs),
    appliedMinutes: requestedMinutes,
    maxAllowedExpiresAt: new Date(maxAllowedMs),
  };
}
