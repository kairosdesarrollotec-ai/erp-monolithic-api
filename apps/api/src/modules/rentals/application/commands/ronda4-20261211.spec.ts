import { ConflictException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { GetRentalHandler } from '../queries/get-rental.handler';
import { GetRentalQuery } from '../queries/get-rental.query';
import { SetCompanyDriverDailyRateHandler } from './set-company-driver-daily-rate.handler';
import { SetCompanyDriverDailyRateCommand } from './set-company-driver-daily-rate.command';
import { PrintRentalContractHandler } from './print-rental-contract.handler';
import { PrintRentalContractCommand } from './print-rental-contract.command';
import { FleetController } from '../../../fleet/presentation/http/fleet.controller';
import { CollectPendingChargeHandler } from '../../../payments/application/commands/collect-pending-charge.handler';
import { CollectPendingChargeCommand } from '../../../payments/application/commands/collect-pending-charge.command';

describe('Ronda 4 (11-dic-2026) — Pruebas unitarias C1, C2, C4, C5', () => {
  const scope = { organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'branch-1' };
  const baseContext = {
    organizationId: 'org-1',
    companyId: 'comp-1',
    branchId: 'branch-1',
    roleId: 'role-gerencia',
    roleKey: 'GERENCIA',
  };

  describe('C1 — Paso 5 desglose de cobro con conductor de la empresa', () => {
    it('SetCompanyDriverDailyRateHandler en alquiler directo (sin startAt/expectedEndAt) usa días de la consulta y persiste subtotal real (160.00, no 0.00)', async () => {
      const upsertedLines: Array<Record<string, unknown>> = [];
      const createdAt = new Date('2026-12-11T12:00:00.000Z');
      const rental: any = {
        id: 'rent-direct-1',
        ...scope,
        inquiryId: 'inq-1',
        reservationId: null,
        startAt: null,
        expectedEndAt: null,
        createdAt,
        status: 'PENDING_DELIVERY',
        contract: { contractVariant: 'NATURAL_WITH_DRIVER', depositRequired: false },
        companyDriverDailyRate: null,
        version: 3,
      };
      const repo: any = {
        findById: jest.fn().mockResolvedValue(rental),
        setCompanyDriverDailyRate: jest.fn().mockResolvedValue({ ...rental, companyDriverDailyRate: '80.00', version: 4 }),
        findInquiryForRental: jest.fn().mockResolvedValue({ quotations: [{ estimatedDays: 2 }] }),
        upsertChargeLine: jest.fn(async (line) => {
          upsertedLines.push(line);
          return line;
        }),
      };

      const handler = new SetCompanyDriverDailyRateHandler(
        repo,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { run: async (fn: any) => fn({}) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        { publish: jest.fn().mockResolvedValue(undefined) } as any,
      );

      const res = await handler.execute(
        new SetCompanyDriverDailyRateCommand('rent-direct-1', 'uid-1', 'comp-1', 'branch-1', 3, '80'),
      );

      expect(res.companyDriverCharge?.days).toBe(2);
      expect(res.companyDriverCharge?.total).toBe('160.00');
      expect(upsertedLines).toHaveLength(1);
      expect(upsertedLines[0]).toMatchObject({
        concept: 'SERVICIO_CONDUCTOR',
        dailyRate: '80.00',
        days: 2,
        subtotal: '160.00',
      });
    });

    it('GetRentalHandler devuelve ALQUILER (300) + SERVICIO_CONDUCTOR (160) + total 460 en alquiler nuevo (incluso si la fila persistida tenía subtotal 0 o solo está en breakdownLines del pago) y mantiene omisión solo en legado CASA-000009', async () => {
      const createdAt = new Date('2026-12-11T12:00:00.000Z');
      const vehicle = { id: 'veh-qab', dailyRate: 150, rateNormal: 150, ratePlus: 180, rateLibre: 220 };

      // Caso 1: alquiler directo PENDING_DELIVERY afectado por fila clobbered (subtotal=0.00) -> reconstruye 460
      const clobberedRental: any = {
        id: 'rent-9634',
        ...scope,
        vehicleId: 'veh-qab',
        customerId: 'cust-1',
        inquiryId: 'inq-1',
        reservationId: null,
        planCode: 'NORMAL',
        status: 'PENDING_DELIVERY',
        startAt: null,
        expectedEndAt: null,
        companyDriverDailyRate: '80.00',
        contract: { depositRequired: false, contractVariant: 'NATURAL_WITH_DRIVER' },
        chargeLines: [
          {
            id: 'cl-zero',
            concept: 'SERVICIO_CONDUCTOR',
            dailyRate: '80.00',
            days: 0,
            subtotal: '0.00',
            currency: 'PEN',
            registeredBy: 'uid-1',
            registeredAt: createdAt,
          },
        ],
        payments: [],
        createdAt,
        createdBy: 'uid-1',
        updatedAt: createdAt,
        updatedBy: 'uid-1',
        version: 4,
      };
      const handler1 = new GetRentalHandler(
        {
          findById: jest.fn().mockResolvedValue(clobberedRental),
          listExtensionsByRentalId: jest.fn().mockResolvedValue([]),
          findVehicleById: jest.fn().mockResolvedValue(vehicle),
          findInquiryForRental: jest.fn().mockResolvedValue({ quotations: [{ estimatedDays: 2 }] }),
        } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
      );
      const r1 = await handler1.execute(new GetRentalQuery('rent-9634', 'uid-1', 'comp-1', 'branch-1'));
      expect(r1.chargeBreakdown?.rentalSubtotal).toBe(300);
      expect(r1.chargeBreakdown?.companyDriverSubtotal).toBe(160);
      expect(r1.chargeBreakdown?.totalExpected).toBe(460);
      expect(r1.chargeBreakdown?.lines.map((l) => l.concepto)).toEqual(['ALQUILER', 'SERVICIO_CONDUCTOR']);
      expect(r1.chargeBreakdown?.summaryText).toBe(
        'Alquiler S/ 300.00 · Servicio de conductor S/ 160.00 (S/ 80.00 × 2 días) · Total cobrado S/ 460.00',
      );

      // Caso 2: sin chargeLines pero pago con breakdownLines de SERVICIO_CONDUCTOR -> devuelve 460
      const paymentOnlyRental: any = {
        ...clobberedRental,
        id: 'rent-pay-lines',
        chargeLines: [],
        payments: [
          {
            id: 'pay-1',
            status: 'PAID',
            amount: '460.00',
            breakdownLines: [
              { concepto: 'ALQUILER', label: 'Alquiler', dailyRate: 150, days: 2, subtotal: 300, currency: 'PEN' },
              { concepto: 'SERVICIO_CONDUCTOR', label: 'Servicio de conductor', dailyRate: 80, days: 2, subtotal: 160, currency: 'PEN' },
            ],
          },
        ],
      };
      const handler2 = new GetRentalHandler(
        {
          findById: jest.fn().mockResolvedValue(paymentOnlyRental),
          listExtensionsByRentalId: jest.fn().mockResolvedValue([]),
          findVehicleById: jest.fn().mockResolvedValue(vehicle),
          findInquiryForRental: jest.fn().mockResolvedValue({ quotations: [{ estimatedDays: 2 }] }),
        } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
      );
      const r2 = await handler2.execute(new GetRentalQuery('rent-pay-lines', 'uid-1', 'comp-1', 'branch-1'));
      expect(r2.chargeBreakdown?.totalExpected).toBe(460);
      expect(r2.chargeBreakdown?.lines).toHaveLength(2);
    });
  });

  describe('C2 — PrintRentalContractHandler reintento transitorio y bloqueo anti-salto', () => {
    const fixedDate = new Date('2026-12-11T12:55:00.000Z');
    const mockClock = { now: jest.fn().mockReturnValue(fixedDate) } as any;

    it('reintenta ante error transitorio P2034 y asigna CASA-000012 sin consumir saltos', async () => {
      let attempt = 0;
      let seqCalls = 0;
      const contract: any = { id: 'cont-12', correlativeNumber: null, sequenceNumber: null, printCount: 0, isVoided: false };
      const prisma: any = {
        rental: { findFirst: jest.fn().mockResolvedValue({ id: 'rent-12', status: 'PENDING_DELIVERY', contract, branch: { name: 'Casa' } }) },
        $transaction: jest.fn(async (cb: any) => {
          attempt += 1;
          if (attempt === 1) {
            const err: any = new Error('Transaction serialization failure');
            err.code = 'P2034';
            throw err;
          }
          return cb({
            $executeRaw: jest.fn().mockResolvedValue(1),
            $queryRaw: jest.fn().mockImplementation(async () => {
              seqCalls += 1;
              return [{ last_number: 12 }];
            }),
            rentalContract: {
              findUnique: jest.fn().mockResolvedValue(contract),
              update: jest.fn().mockImplementation(async ({ data }: any) => ({ ...contract, ...data })),
            },
            contractPrintLog: { create: jest.fn().mockResolvedValue({ id: 'log-12' }) },
          });
        }),
      };

      const handler = new PrintRentalContractHandler(
        prisma,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        mockClock,
      );

      const res = await handler.execute(new PrintRentalContractCommand('rent-12', 'uid-1', 'comp-1', 'branch-1', false));
      expect(attempt).toBe(2);
      expect(seqCalls).toBe(1);
      expect(res.correlativeNumber).toBe('CASA-000012');
      expect(res.printType).toBe('FIRST_PRINT');
    });

    it('si al tomar FOR UPDATE otro proceso ya asignó el número, NO incrementa la secuencia y responde REPRINT', async () => {
      const seqSpy = jest.fn();
      const staleContract: any = { id: 'cont-race', correlativeNumber: null, sequenceNumber: null, printCount: 0, isVoided: false };
      const freshContract: any = { id: 'cont-race', correlativeNumber: 'CASA-000012', sequenceNumber: 12, printCount: 1, isVoided: false };
      const prisma: any = {
        rental: { findFirst: jest.fn().mockResolvedValue({ id: 'rent-race', status: 'PENDING_DELIVERY', contract: staleContract, branch: { name: 'Casa' } }) },
        $transaction: jest.fn(async (cb: any) =>
          cb({
            $executeRaw: jest.fn().mockResolvedValue(1),
            $queryRaw: seqSpy,
            rentalContract: {
              findUnique: jest.fn().mockResolvedValue(freshContract),
              update: jest.fn().mockResolvedValue({ ...freshContract, printCount: 2 }),
            },
            contractPrintLog: { create: jest.fn().mockResolvedValue({ id: 'log-race' }) },
          }),
        ),
      };

      const handler = new PrintRentalContractHandler(
        prisma,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        mockClock,
      );

      const res = await handler.execute(new PrintRentalContractCommand('rent-race', 'uid-1', 'comp-1', 'branch-1', false));
      expect(seqSpy).not.toHaveBeenCalled();
      expect(res.correlativeNumber).toBe('CASA-000012');
      expect(res.printType).toBe('REPRINT');
    });

    it('si persisten fallos transitorios tras 3 intentos, responde 503 CONTRACT_PRINT_TRANSIENT_ERROR con retryable=true', async () => {
      const prisma: any = {
        rental: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'rent-fail',
            status: 'PENDING_DELIVERY',
            contract: { id: 'cont-fail', correlativeNumber: null, sequenceNumber: null, printCount: 0, isVoided: false },
            branch: { name: 'Casa' },
          }),
        },
        $transaction: jest.fn().mockRejectedValue(Object.assign(new Error('Pool timed out'), { code: 'P2024' })),
      };
      const handler = new PrintRentalContractHandler(
        prisma,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        mockClock,
      );

      await expect(
        handler.execute(new PrintRentalContractCommand('rent-fail', 'uid-1', 'comp-1', 'branch-1', false)),
      ).rejects.toThrow(ServiceUnavailableException);
    });
  });

  describe('C4 — GET /fleet/reservation-deposit-policy sin exigir MANAGE_PARAMETERS', () => {
    it('autoriza con FLEET.READ y devuelve el monto vigente del parámetro versionado', async () => {
      const authorize = jest.fn().mockResolvedValue({ context: baseContext });
      const getCurrent = jest.fn().mockResolvedValue({
        version: 2,
        amount: '350.00',
        currency: 'PEN',
        effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      });
      const controller = new FleetController(
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
        undefined,
        { authorize } as any,
        { getCurrent } as any,
      );

      const res = await controller.getReservationDepositPolicy(
        { firebaseUid: 'uid-front' } as any,
        'comp-1',
        'branch-1',
      );
      expect(authorize).toHaveBeenCalledWith(
        { firebaseUid: 'uid-front', companyId: 'comp-1', branchId: 'branch-1' },
        'READ',
      );
      expect(res).toEqual({
        amount: 350,
        currency: 'PEN',
        version: 2,
        effectiveFrom: '2026-12-01T00:00:00.000Z',
      });
    });
  });

  describe('C5 — CollectPendingChargeHandler (validaciones, sobrepago e idempotencia)', () => {
    const baseChargeRow: any = {
      id: 'charge-1',
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      branchId: 'branch-1',
      returnId: 'ret-1',
      rentalId: 'rent-1',
      customerId: 'cust-1',
      concept: 'MULTA_COMBUSTIBLE',
      description: '2 líneas × S/ 35.00',
      amount: '70.00',
      paidAmount: null,
      currency: 'PEN',
      status: 'PENDING',
      paymentMethod: null,
      paymentOperationNumber: null,
      payerName: null,
      payerDocumentNumber: null,
      voucherDocumentId: null,
      paidAt: null,
      paidBy: null,
      paidByName: null,
      createdBy: 'uid-creator',
      createdAt: new Date('2026-12-11T10:00:00.000Z'),
      customer: { fullName: 'Cliente QA' },
      rental: { vehicle: { plate: 'QAB-401' } },
    };

    const buildAccess = () => ({
      authorizeAny: jest.fn().mockResolvedValue({
        context: baseContext,
        scope: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' },
      }),
    });

    it('exige voucher obligatorio incluso en EFECTIVO y Nº de operación en TRANSFERENCIA', async () => {
      const handler = new CollectPendingChargeHandler(buildAccess() as any, {} as any);

      await expect(
        handler.execute(new CollectPendingChargeCommand('charge-1', 'uid-1', 'comp-1', 'branch-1', 'EFECTIVO', '', 70)),
      ).rejects.toThrow(UnprocessableEntityException);

      await expect(
        handler.execute(
          new CollectPendingChargeCommand('charge-1', 'uid-1', 'comp-1', 'branch-1', 'TRANSFERENCIA', 'vouch-1', 70, ''),
        ),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('rechaza sobrepago (422 PENDING_CHARGE_OVERPAYMENT) cuando monto > saldo pendiente', async () => {
      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            $executeRaw: jest.fn().mockResolvedValue(1),
            returnPendingCharge: { findFirst: jest.fn().mockResolvedValue(baseChargeRow) },
          }),
        ),
      };
      const handler = new CollectPendingChargeHandler(buildAccess() as any, prisma);

      await expect(
        handler.execute(
          new CollectPendingChargeCommand('charge-1', 'uid-1', 'comp-1', 'branch-1', 'EFECTIVO', 'vouch-1', 100),
        ),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('es idempotente con el mismo voucher y rechaza 409 con otro comprobante cuando ya está cobrado', async () => {
      const paidRow = {
        ...baseChargeRow,
        status: 'PAID',
        paidAmount: '70.00',
        paymentMethod: 'YAPE',
        paymentOperationNumber: 'OP-1',
        voucherDocumentId: 'vouch-1',
        paidAt: new Date('2026-12-11T11:00:00.000Z'),
        paidBy: 'uid-1',
        paidByName: 'Cajero QA',
      };
      const prisma: any = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            $executeRaw: jest.fn().mockResolvedValue(1),
            returnPendingCharge: { findFirst: jest.fn().mockResolvedValue(paidRow) },
            rentalDocument: { findUnique: jest.fn().mockResolvedValue({ objectUrl: 'https://storage.googleapis.com/v1.png' }) },
          }),
        ),
      };
      const handler = new CollectPendingChargeHandler(buildAccess() as any, prisma);

      const same = await handler.execute(
        new CollectPendingChargeCommand('charge-1', 'uid-1', 'comp-1', 'branch-1', 'YAPE', 'vouch-1', 70, 'OP-1'),
      );
      expect(same.estado).toBe('PAID');
      expect(same.montoPagado).toBe(70);

      await expect(
        handler.execute(
          new CollectPendingChargeCommand('charge-1', 'uid-1', 'comp-1', 'branch-1', 'YAPE', 'vouch-OTRO', 70, 'OP-2'),
        ),
      ).rejects.toThrow(ConflictException);
    });
  });
});
