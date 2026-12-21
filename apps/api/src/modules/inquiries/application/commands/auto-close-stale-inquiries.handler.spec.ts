import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { SCOPE, buildInquiry, buildInquiryRepository, buildTransactionManager, FixedClock } from '../../testing/inquiry-test-fixtures';
import {
  AutoCloseStaleInquiriesHandler,
  INQUIRY_AUTO_CLOSE_ACTOR,
  INQUIRY_AUTO_CLOSE_REASON,
} from './auto-close-stale-inquiries.handler';

const NOW = new Date('2026-12-21T15:00:00Z');

function build(stale: unknown[] = []) {
  const inquiries = buildInquiryRepository(buildInquiry());
  inquiries.findStaleOpenInquiries.mockResolvedValue(stale as never);
  const audit = { recordInquiryEvent: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<AuditEventRepositoryPort>;
  const transactions = buildTransactionManager();
  const outbox = { publish: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<OutboxEventRepositoryPort>;
  const handler = new AutoCloseStaleInquiriesHandler(inquiries, audit, transactions, outbox, new FixedClock(NOW));
  return { handler, inquiries, audit, transactions, outbox };
}

const stale = (id: string, version = 1) => ({ id, ...SCOPE, version, channel: 'WHATSAPP', customerId: null, createdAt: new Date('2026-11-01T00:00:00Z') });

describe('AutoCloseStaleInquiriesHandler', () => {
  it('busca las consultas registradas hace 30 días o más', async () => {
    const { handler, inquiries } = build([]);
    await handler.execute();
    const cutoff = inquiries.findStaleOpenInquiries.mock.calls[0][0];
    expect(cutoff.toISOString()).toBe('2026-11-21T15:00:00.000Z');
  });

  it('cierra cada consulta con motivo automático, auditoría de sistema y evento, en una transacción', async () => {
    const { handler, inquiries, audit, outbox, transactions } = build([stale('inq-1', 3)]);
    const result = await handler.execute();
    expect(result).toEqual({ closed: 1, skipped: 0 });
    expect(inquiries.close).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'inq-1', expectedVersion: 3, reason: INQUIRY_AUTO_CLOSE_REASON }),
      ['REGISTRADA', 'COTIZADA'],
      transactions.tx,
    );
    expect(audit.recordInquiryEvent).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: INQUIRY_AUTO_CLOSE_ACTOR, action: 'INQUIRY_AUTO_CLOSED' }),
      transactions.tx,
    );
    expect(outbox.publish).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'ConsultaCerrada.v1' }),
      transactions.tx,
    );
  });

  it('si una consulta cambió justo antes (conflicto de versión) la omite y sigue con las demás', async () => {
    const { handler, inquiries } = build([stale('inq-1'), stale('inq-2')]);
    inquiries.close.mockRejectedValueOnce(new Error('version conflict'));
    const result = await handler.execute();
    expect(result).toEqual({ closed: 1, skipped: 1 });
  });
});
