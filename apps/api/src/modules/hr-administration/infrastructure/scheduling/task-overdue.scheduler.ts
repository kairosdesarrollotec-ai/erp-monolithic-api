import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { isEnvFlagEnabled } from '../../../../common/config/env-flag';
import { NotifyOverdueTasksHandler } from '../../application/commands/notify-overdue-tasks.handler';

export const DEFAULT_TASK_OVERDUE_INTERVAL_MS = 60 * 60_000; // Cada 1 hora

/**
 * REQ-VR-17 / BR-ADP-PROP-05: Programador periódico que evalúa pendientes vencidos
 * con checklist y emite una sola notificación interna al colaborador responsable.
 * Desactivado bajo Jest y controlable con TASK_OVERDUE_SCHEDULER=off.
 */
@Injectable()
export class TaskOverdueScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskOverdueScheduler.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(private readonly handler: NotifyOverdueTasksHandler) {}

  onModuleInit(): void {
    if (!isEnvFlagEnabled(process.env.TASK_OVERDUE_SCHEDULER) || process.env.JEST_WORKER_ID !== undefined) {
      return;
    }
    const configured = Number(process.env.TASK_OVERDUE_INTERVAL_MS);
    const intervalMs = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_TASK_OVERDUE_INTERVAL_MS;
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
      const result = await this.handler.execute();
      if (result.notified > 0) {
        this.logger.log(`Avisos de pendientes vencidos: ${result.notified} emitidos (${result.checked} evaluados).`);
      }
    } catch (error) {
      this.logger.error(`No se pudieron evaluar los pendientes vencidos: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
