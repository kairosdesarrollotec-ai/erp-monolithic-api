import { Injectable, Logger } from '@nestjs/common';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { InquiryRepositoryPort } from '../ports/inquiry-repository.port';

/** Reunión 21-dic-2026: una consulta sin conversión se cierra sola a los 30 días desde su registro. */
export const INQUIRY_AUTO_CLOSE_DAYS = 30;
export const INQUIRY_AUTO_CLOSE_REASON = 'Cierre automático: 30 días sin conversión';
export const INQUIRY_AUTO_CLOSE_ACTOR = 'SYSTEM';
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 200;

export interface AutoCloseResult {
  closed: number;
  skipped: number;
}

/**
 * Cierra por el sistema las consultas REGISTRADA/COTIZADA con 30 o más días desde su registro que no tienen reserva ni
 * alquiler. Mismo efecto que `CloseInquiryHandler` (estado, interacción, auditoría `INQUIRY_AUTO_CLOSED` y evento
 * `ConsultaCerrada.v1`), cada consulta en su propia transacción: un conflicto de versión (alguien la tocó justo antes) la
 * omite y se reintenta en el siguiente barrido. Idempotente y seguro con varias réplicas.
 */
@Injectable()
export class AutoCloseStaleInquiriesHandler {
  private readonly logger = new Logger(AutoCloseStaleInquiriesHandler.name);

  constructor(
    private readonly inquiries: InquiryRepositoryPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(days: number = INQUIRY_AUTO_CLOSE_DAYS): Promise<AutoCloseResult> {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - days * DAY_MS);
    const stale = await this.inquiries.findStaleOpenInquiries(cutoff, BATCH_SIZE);
    let closed = 0;
    let skipped = 0;

    for (const item of stale) {
      const scope = {
        organizationId: item.organizationId,
        operatingCompanyId: item.operatingCompanyId,
        branchId: item.branchId,
      };
      try {
        await this.transactionManager.run(async (tx) => {
          const result = await this.inquiries.close(
            {
              id: item.id,
              ...scope,
              expectedVersion: item.version,
              reason: INQUIRY_AUTO_CLOSE_REASON,
              interaction: { channel: item.channel, outcome: 'CERRADA_SIN_CONVERSION', note: INQUIRY_AUTO_CLOSE_REASON },
            },
            ['REGISTRADA', 'COTIZADA'],
            tx,
          );
          await this.auditRepository.recordInquiryEvent(
            {
              organizationId: item.organizationId,
              actorUserId: INQUIRY_AUTO_CLOSE_ACTOR,
              inquiryId: result.id,
              action: 'INQUIRY_AUTO_CLOSED',
              changes: { reason: INQUIRY_AUTO_CLOSE_REASON, days },
            },
            tx,
          );
          await this.outboxRepository.publish(
            {
              aggregateType: 'inquiry',
              aggregateId: result.id,
              eventType: 'ConsultaCerrada.v1',
              payload: {
                inquiryId: result.id,
                organizationId: item.organizationId,
                operatingCompanyId: item.operatingCompanyId,
                branchId: item.branchId,
                customerId: result.customerId,
                reason: INQUIRY_AUTO_CLOSE_REASON,
                closedBy: INQUIRY_AUTO_CLOSE_ACTOR,
                closedAt: now.toISOString(),
              },
            },
            tx,
          );
        });
        closed += 1;
      } catch (error) {
        skipped += 1;
        this.logger.warn(`Consulta omitida en el cierre automático (${(error as Error).name}).`);
      }
    }
    return { closed, skipped };
  }
}
