import { ForbiddenException } from '@nestjs/common';
import { ListPaymentMovementsHandler } from './list-payment-movements.handler';
import { ListPaymentMovementsQuery } from './list-payment-movements.query';

const SCOPE = { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' };

describe('ListPaymentMovementsHandler (Finanzas: pagos recibidos)', () => {
  it('autoriza PAYMENT.READ_LIST y lista con el scope del actor, no el del cliente', async () => {
    const access = { authorize: jest.fn().mockResolvedValue({ context: {}, scope: SCOPE }) } as any;
    const movements = { list: jest.fn().mockResolvedValue({ data: [], total: 0 }) } as any;
    const handler = new ListPaymentMovementsHandler(access, movements);

    await handler.execute(new ListPaymentMovementsQuery('uid-1', 'comp-1', 'branch-1', 'RENT', 10, 20));

    expect(access.authorize).toHaveBeenCalledWith(expect.objectContaining({ firebaseUid: 'uid-1' }), 'READ_LIST');
    expect(movements.list).toHaveBeenCalledWith(SCOPE, { source: 'RENT', limit: 10, offset: 20 });
  });

  it('sin permiso no consulta nada', async () => {
    const access = { authorize: jest.fn().mockRejectedValue(new ForbiddenException()) } as any;
    const movements = { list: jest.fn() } as any;
    const handler = new ListPaymentMovementsHandler(access, movements);

    await expect(handler.execute(new ListPaymentMovementsQuery('uid-1', 'comp-1', 'branch-1'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(movements.list).not.toHaveBeenCalled();
  });
});
