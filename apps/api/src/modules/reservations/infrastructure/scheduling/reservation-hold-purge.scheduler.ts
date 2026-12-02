import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ReservationRepositoryPort } from '../../application/ports/reservation-repository.port';
import { isEnvFlagEnabled } from '../../../../common/config/env-flag';

/** Barrido periódico de limpieza cada 5 min; la corrección NO depende de este job (las lecturas ignoran vencidos). */
export const DEFAULT_HOLD_PURGE_INTERVAL_MS = 5 * 60_000;

/**
 * T5 (Ola 2): programador periódico (`setInterval` sin dependencias nuevas, mismo patrón que ReturnAlertScheduler)
 * que depura filas vencidas de `reservation_vehicle_holds` (`expires_at <= now()`).
 * Seguro con varias réplicas (DELETE idempotente). Desactivable con `RESERVATION_HOLD_PURGE_SCHEDULER=off`;
 * nunca arranca bajo Jest. Los logs solo registran conteos (sin datos personales).
 */
@Injectable()
export class ReservationHoldPurgeScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReservationHoldPurgeScheduler.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly reservations: ReservationRepositoryPort) {}

  onModuleInit(): void {
    if (!isEnvFlagEnabled(process.env.RESERVATION_HOLD_PURGE_SCHEDULER) || process.env.JEST_WORKER_ID !== undefined) {
      return;
    }
    const configured = Number(process.env.RESERVATION_HOLD_PURGE_INTERVAL_MS);
    const intervalMs = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_HOLD_PURGE_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      if (!this.reservations.purgeExpiredHolds) return 0;
      const purged = await this.reservations.purgeExpiredHolds();
      if (purged > 0) {
        this.logger.log(`Bloqueos temporales de borradores vencidos depurados: ${purged}.`);
      }
      return purged;
    } catch (error) {
      this.logger.error(`Error al depurar bloqueos temporales vencidos: ${(error as Error).name}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
