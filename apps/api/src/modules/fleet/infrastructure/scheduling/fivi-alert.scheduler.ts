import { Injectable, Logger, Optional, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { isEnvFlagEnabled } from '../../../../common/config/env-flag';
import { FiviAlertService } from '../../application/services/fivi-alert.service';
import { VehicleDocumentExpiryAlertService } from '../../application/services/vehicle-document-expiry-alert.service';

export const DEFAULT_FIVI_ALERT_INTERVAL_MS = 5 * 60_000; // cada 5 minutos

/**
 * Programador periódico (`setInterval`, mismo patrón que los demás) de los recordatorios y avisos de la FIVI.
 * Seguro con varias réplicas: los recordatorios se deduplican por vehículo/formato/vencimiento y los avisos por
 * `sourceEventId`. Desactivable con `FIVI_ALERT_SCHEDULER=off`; nunca arranca bajo Jest.
 */
@Injectable()
export class FiviAlertScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FiviAlertScheduler.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(
    private readonly service: FiviAlertService,
    /** 18-dic-2026 (#64/#8): avisos de vencimiento de SOAT / revisión técnica a Gerencia, en la misma pasada. */
    @Optional() private readonly documentExpiryAlerts?: VehicleDocumentExpiryAlertService,
  ) {}

  onModuleInit(): void {
    if (!isEnvFlagEnabled(process.env.FIVI_ALERT_SCHEDULER) || process.env.JEST_WORKER_ID !== undefined) {
      return;
    }
    const configured = Number(process.env.FIVI_ALERT_INTERVAL_MS);
    const intervalMs = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_FIVI_ALERT_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.service.run();
    } catch (error) {
      this.logger.error(`No se pudieron procesar los recordatorios de FIVI: ${(error as Error).name}`);
    }
    try {
      await this.documentExpiryAlerts?.run();
    } catch (error) {
      this.logger.error(`No se pudieron procesar los avisos de vencimiento de documentos: ${(error as Error).name}`);
    } finally {
      this.running = false;
    }
  }
}
