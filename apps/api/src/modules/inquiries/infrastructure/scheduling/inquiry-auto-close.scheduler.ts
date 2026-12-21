import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { isEnvFlagEnabled } from '../../../../common/config/env-flag';
import {
  AutoCloseStaleInquiriesHandler,
  INQUIRY_AUTO_CLOSE_DAYS,
} from '../../application/commands/auto-close-stale-inquiries.handler';

/** Barrido cada hora; el cierre es idempotente. */
export const DEFAULT_INQUIRY_AUTO_CLOSE_INTERVAL_MS = 60 * 60_000;

/**
 * Reunión 21-dic-2026: programador periódico (`setInterval`, mismo patrón que ReservationHoldPurgeScheduler) que cierra
 * las consultas con 30+ días sin conversión. Desactivable con `INQUIRY_AUTO_CLOSE_SCHEDULER=off`; días configurables con
 * `INQUIRY_AUTO_CLOSE_DAYS`; nunca arranca bajo Jest. Los logs solo registran conteos.
 */
@Injectable()
export class InquiryAutoCloseScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InquiryAutoCloseScheduler.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly autoClose: AutoCloseStaleInquiriesHandler) {}

  onModuleInit(): void {
    if (!isEnvFlagEnabled(process.env.INQUIRY_AUTO_CLOSE_SCHEDULER) || process.env.JEST_WORKER_ID !== undefined) {
      return;
    }
    const configured = Number(process.env.INQUIRY_AUTO_CLOSE_INTERVAL_MS);
    const intervalMs = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_INQUIRY_AUTO_CLOSE_INTERVAL_MS;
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
      const configuredDays = Number(process.env.INQUIRY_AUTO_CLOSE_DAYS);
      const days = Number.isFinite(configuredDays) && configuredDays >= 1 ? Math.floor(configuredDays) : INQUIRY_AUTO_CLOSE_DAYS;
      const { closed, skipped } = await this.autoClose.execute(days);
      if (closed > 0 || skipped > 0) {
        this.logger.log(`Cierre automático de consultas: cerradas ${closed}, omitidas ${skipped}.`);
      }
      return closed;
    } catch (error) {
      this.logger.error(`Error en el cierre automático de consultas: ${(error as Error).name}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
