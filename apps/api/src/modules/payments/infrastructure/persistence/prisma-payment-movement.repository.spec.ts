import { PrismaPaymentMovementRepository } from './prisma-payment-movement.repository';

const SCOPE = { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' };
const party = { customer: { fullName: 'Maria Quispe' }, vehicle: { plate: 'D0Y-704' } };

function buildPrisma() {
  return {
    reservation: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'res-1', paymentAmount: 300, currency: 'PEN', paymentMethod: 'YAPE', paymentOperationNumber: 'Y-1', payerName: 'Maria',
          paymentVoucherDocumentId: 'rdoc-1', paymentValidatedAt: new Date('2026-12-07T10:00:00Z'), createdAt: new Date('2026-12-07T09:00:00Z'),
          paymentRegisteredBy: 'uid-a', ...party,
        },
      ]),
      count: jest.fn().mockResolvedValue(1),
    },
    rentalDeposit: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'dep-1', rentalId: 'rent-1', paymentAmount: 500, currency: 'PEN', paymentMethod: 'TRANSFERENCIA', paymentOperationNumber: 'T-9',
          payerName: 'Maria', payerDocumentNumber: '44556677', paymentVoucherDocumentId: 'doc-1', createdAt: new Date('2026-12-07T12:00:00Z'),
          paymentRegisteredBy: 'uid-b', rental: party,
        },
      ]),
      count: jest.fn().mockResolvedValue(1),
    },
    rentalPayment: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'pay-1', rentalId: 'rent-1', amount: 600, currency: 'PEN', method: 'EFECTIVO', operationNumber: null, payerName: null,
          payerDocumentNumber: null, voucherDocumentId: null, registeredAt: new Date('2026-12-07T11:00:00Z'), registeredBy: 'uid-b', rental: party,
        },
      ]),
      count: jest.fn().mockResolvedValue(1),
    },
    reservationDocument: { findMany: jest.fn().mockResolvedValue([{ id: 'rdoc-1', objectUrl: 'gs://res/voucher.jpg' }]) },
    rentalDocument: { findMany: jest.fn().mockResolvedValue([{ id: 'doc-1', objectUrl: 'gs://rent/voucher.jpg' }]) },
  };
}

describe('PrismaPaymentMovementRepository', () => {
  it('mezcla los tres origenes del mas reciente al mas antiguo con medio, nº de operacion, pagador y URL del voucher', async () => {
    const prisma = buildPrisma();
    const repo = new PrismaPaymentMovementRepository(prisma as any);

    const { data, total } = await repo.list(SCOPE, { limit: 10, offset: 0 });

    expect(total).toBe(3);
    expect(data.map((m) => m.id)).toEqual(['dep-1', 'pay-1', 'res-1']);
    expect(data[0]).toMatchObject({ source: 'GUARANTEE', method: 'TRANSFERENCIA', operationNumber: 'T-9', payerName: 'Maria', voucherUrl: 'gs://rent/voucher.jpg', rentalId: 'rent-1' });
    expect(data[1]).toMatchObject({ source: 'RENT', method: 'EFECTIVO', voucherUrl: null });
    expect(data[2]).toMatchObject({ source: 'RESERVATION', amount: 300, voucherUrl: 'gs://res/voucher.jpg', reservationId: 'res-1', clientName: 'Maria Quispe' });
  });

  it('aisla por empresa y sede en cada origen y no incluye cuenta destino', async () => {
    const prisma = buildPrisma();
    const repo = new PrismaPaymentMovementRepository(prisma as any);

    const { data } = await repo.list(SCOPE, { limit: 10, offset: 0 });

    expect(prisma.reservation.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'branch-1' });
    expect(prisma.rentalDeposit.findMany.mock.calls[0][0].where.rental).toEqual({ operatingCompanyId: 'comp-1', branchId: 'branch-1' });
    expect(prisma.rentalPayment.findMany.mock.calls[0][0].where.rental).toEqual({ operatingCompanyId: 'comp-1', branchId: 'branch-1' });
    for (const m of data) expect(m).not.toHaveProperty('destinationBankAccountId');
  });

  it('filtra por origen: solo consulta ese origen y pagina con offset', async () => {
    const prisma = buildPrisma();
    const repo = new PrismaPaymentMovementRepository(prisma as any);

    const { data, total } = await repo.list(SCOPE, { source: 'RENT', limit: 1, offset: 0 });

    expect(prisma.reservation.findMany).not.toHaveBeenCalled();
    expect(prisma.rentalDeposit.findMany).not.toHaveBeenCalled();
    expect(data).toHaveLength(1);
    expect(total).toBe(1);
    expect(data[0].source).toBe('RENT');
  });
});
