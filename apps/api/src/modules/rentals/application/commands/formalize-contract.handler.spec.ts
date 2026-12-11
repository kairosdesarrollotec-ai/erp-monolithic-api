import { BadRequestException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { FormalizeContractHandler } from './formalize-contract.handler';
import { FormalizeContractCommand } from './formalize-contract.command';
import { FormalizeContractDto } from '../../presentation/http/dto/formalize-contract.dto';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { TemplateRepositoryPort, TemplateRecord } from '../../../templates/application/ports/template-repository.port';
import { ContractTemplateResolver } from '../services/contract-template-resolver';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import {
  ExternalAgentVerificationRequiredError,
  GuaranteeBelowRequiredError,
  GuaranteePaymentProofRequiredError,
  GuaranteeVoucherNotFoundError,
  RentPaymentProofRequiredError,
  RentalStateConflictError,
  ReservationCreditExceedsGuaranteeError,
} from '../../domain/rental-errors';
import {
  ReservationCreditCurrencyMismatchError,
  ReservationCreditSource,
} from '../../domain/reservation-credit';
import { testRole } from '../../../users/testing/role-fixtures';

describe('FormalizeContractHandler', () => {
  const fakeRental: RentalRecord = {
    id: 'rent-500',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    inquiryId: null,
    reservationId: null,
    customerId: 'cust-1',
    customerName: 'Luis Vargas',
    customerDocNumber: '22334455',
    vehicleId: 'veh-1',
    vehiclePlate: 'JKL-004',
    vehicleBrand: 'Toyota',
    vehicleModel: 'Yaris',
    vehicleDepositMinimum: null,
    planCode: 'NORMAL',
    status: 'CONTRACTING',
    startAt: new Date(),
    expectedEndAt: new Date(Date.now() + 86400000),
    alcoholTestResult: 'FAVORABLE',
    createdAt: new Date(),
    createdBy: 'uid-user',
    updatedAt: new Date(),
    updatedBy: 'uid-user',
    version: 4,
  };

  const fakeTx = {} as any;

  function template(type: string, id: string): TemplateRecord {
    return {
      id,
      organizationId: 'org-1',
      companyId: 'comp-1',
      type,
      name: `Contrato ${type}`,
      version: 1,
      status: 'ACTIVE',
      documentUrl: 'https://storage.example.com/tpl.pdf',
      documentFormat: 'PDF',
      effectiveFrom: new Date(),
      createdAt: new Date(),
      createdBy: 'uid-admin',
      updatedAt: new Date(),
      updatedBy: 'uid-admin',
    };
  }

  const genericTemplate = template('RENTAL_CONTRACT', 'tpl-active');

  function reservationSource(overrides: Partial<ReservationCreditSource> = {}): ReservationCreditSource {
    return {
      reservationId: 'res-1',
      status: 'CONFIRMED',
      amount: '300.00',
      currency: 'PEN',
      paymentValidatedAt: new Date('2026-10-01T10:00:00Z'),
      ...overrides,
    };
  }

  function buildDeps(
    options: {
      activeByType?: Record<string, TemplateRecord>;
      rental?: RentalRecord;
      reservation?: ReservationCreditSource | null;
      responsibilityDocs?: number;
      voucher?: { documentType: string } | null;
    } = {},
  ) {
    const activeByType = options.activeByType ?? { RENTAL_CONTRACT: genericTemplate };
    const rental = options.rental ?? fakeRental;
    const rentals = {
      findById: jest.fn().mockResolvedValue(rental),
      findVehicleById: jest.fn().mockResolvedValue({
        id: rental.vehicleId ?? 'veh-1',
        depositMinimum: 500,
        dailyRate: 100,
        rateNormal: 100,
        ratePlus: 120,
        rateLibre: 150,
      }),
      findCompanyBankAccountById: jest.fn().mockImplementation(async (id: string) => {
        if (id === 'acc-not-found') return null;
        return {
          id,
          organizationId: 'org-1',
          operatingCompanyId: 'comp-1',
          bankName: 'BCP',
          accountNumber: '191-1234567-0-01',
          currency: 'PEN',
          active: true,
          createdAt: new Date(),
        };
      }),
      findReservationCreditSource: jest.fn().mockResolvedValue(options.reservation ?? null),
      findInquiryForRental: jest.fn().mockResolvedValue(null),
      countRentalDocumentsByType: jest.fn().mockResolvedValue(options.responsibilityDocs ?? 0),
      findRentalDocumentById: jest.fn().mockResolvedValue(options.voucher === undefined ? { id: 'doc-rent-voucher', documentType: 'PAYMENT_VOUCHER' } : options.voucher),
      formalizeContract: jest.fn().mockResolvedValue({ ...rental, status: 'PENDING_DELIVERY', version: 5 }),
    } as unknown as jest.Mocked<RentalRepositoryPort>;

    const templateRepository = {
      findActive: jest.fn(async (_c: string, type: string) => activeByType[type] ?? null),
    } as unknown as jest.Mocked<TemplateRepositoryPort>;
    const templateResolver = new ContractTemplateResolver(templateRepository);

    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        ...testRole('FRONT_OFFICE'),
      }),
    } as unknown as jest.Mocked<WorkContextAuthorizationService>;

    const matrixAuth = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<MatrixAuthorizationService>;

    const transactionManager: jest.Mocked<TransactionManagerPort> = {
      run: jest.fn((work: any) => work(fakeTx)),
    };

    const auditRepository = {
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuditEventRepositoryPort>;

    const outboxRepository: jest.Mocked<OutboxEventRepositoryPort> = {
      publish: jest.fn().mockResolvedValue(undefined),
    };

    const handler = new FormalizeContractHandler(
      rentals,
      templateResolver,
      workContext,
      matrixAuth,
      transactionManager,
      auditRepository,
      outboxRepository,
    );

    return { handler, rentals, templateRepository, workContext, matrixAuth, transactionManager, auditRepository, outboxRepository };
  }

  function command(overrides: {
    id?: string;
    depositAmount?: string;
    depositCurrency?: string;
    contractVariant?: ConstructorParameters<typeof FormalizeContractCommand>[9];
    /** undefined = comprobante por defecto (EFECTIVO con nº de recibo); null = sin comprobante. */
    payment?: ConstructorParameters<typeof FormalizeContractCommand>[10] | null;
    rentPayment?: ConstructorParameters<typeof FormalizeContractCommand>[12] | null;
  } = {}) {
    return new FormalizeContractCommand(
      overrides.id ?? 'rent-500',
      'uid-1',
      'comp-1',
      'branch-1',
      4,
      'doc-ref-001',
      overrides.depositAmount ?? (overrides.contractVariant?.withCompanyDriver ? undefined : '500.00'),
      overrides.depositCurrency ?? (overrides.contractVariant?.withCompanyDriver ? undefined : 'PEN'),
      undefined,
      overrides.contractVariant,
      overrides.payment === null
        ? undefined
        : (overrides.payment ?? {
            method: 'EFECTIVO',
            operationNumber: 'REC-001',
            payerName: 'Luis Vargas',
            payerIsExternalAgent: false,
            externalAgentVerified: false,
          }),
      true,
      overrides.rentPayment === null
        ? undefined
        : (overrides.rentPayment ?? {
            method: 'EFECTIVO',
            amount: '500.00',
            voucherDocumentId: 'doc-rent-voucher',
          }),
    );
  }

  const reservationRental: RentalRecord = { ...fakeRental, reservationId: 'res-1' };

  it('TPL-TODO-001: resuelve la plantilla activa desde templates y transiciona a PENDING_DELIVERY', async () => {
    const deps = buildDeps();

    const result = await deps.handler.execute(command());

    expect(result.status).toBe('PENDING_DELIVERY');
    expect(deps.templateRepository.findActive).toHaveBeenCalledWith('comp-1', 'RENTAL_CONTRACT', 'org-1');
    expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
      expect.objectContaining({
        rentalId: 'rent-500',
        templateId: 'tpl-active',
        depositAmount: '500.00',
        reservationCreditAmount: '0.00',
      }),
      fakeTx,
    );
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CONTRACT_FORMALIZED', changes: expect.objectContaining({ templateId: 'tpl-active' }) }),
      fakeTx,
    );
    const publishCalls = deps.outboxRepository.publish.mock.calls.map((c) => c[0].eventType);
    expect(publishCalls).toContain('ContratoFirmado.v1');
    expect(publishCalls).toContain('PagoRegistrado.v1');
  });

  it('monto deposito <= 0 → BadRequestException con code INVALID_DEPOSIT_AMOUNT', async () => {
    const deps = buildDeps();

    await expect(deps.handler.execute(command({ depositAmount: '0' }))).rejects.toThrow(BadRequestException);
    await expect(deps.handler.execute(command({ depositAmount: '-50' }))).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_DEPOSIT_AMOUNT' }),
    });
  });

  it('estado distinto de CONTRACTING → RentalStateConflictError', async () => {
    const deps = buildDeps();
    deps.rentals.findById.mockResolvedValue({ ...fakeRental, status: 'DRAFT' });

    await expect(deps.handler.execute(command())).rejects.toThrow(RentalStateConflictError);
  });

  it('sin plantilla ACTIVE en tabla templates → BadRequestException con code NO_ACTIVE_CONTRACT_TEMPLATE', async () => {
    const deps = buildDeps({ activeByType: {} });

    await expect(deps.handler.execute(command())).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NO_ACTIVE_CONTRACT_TEMPLATE' }),
    });
  });

  it('alquiler no encontrado → NotFoundException', async () => {
    const deps = buildDeps();
    deps.rentals.findById.mockResolvedValue(null);

    await expect(deps.handler.execute(command({ id: 'rent-inexistente' }))).rejects.toThrow(NotFoundException);
  });

  describe('BR-DOC-003 - seleccion de plantilla por combinacion', () => {
    it('usa la plantilla de la combinacion elegida y registra la combinacion en contrato y auditoria', async () => {
      const deps = buildDeps({
        activeByType: {
          RENTAL_CONTRACT: genericTemplate,
          RENTAL_CONTRACT_LEGAL_DRIVER: template('RENTAL_CONTRACT_LEGAL_DRIVER', 'tpl-legal-driver'),
        },
      });

      await deps.handler.execute(command({ contractVariant: { holderType: 'LEGAL', withCompanyDriver: true } }));

      expect(deps.templateRepository.findActive).toHaveBeenCalledWith('comp-1', 'RENTAL_CONTRACT_LEGAL_DRIVER', 'org-1');
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'tpl-legal-driver', contractVariant: 'LEGAL_WITH_DRIVER' }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          changes: expect.objectContaining({
            templateId: 'tpl-legal-driver',
            contractVariant: 'LEGAL_WITH_DRIVER',
            templateFallbackUsed: false,
          }),
        }),
        fakeTx,
      );
    });

    it('natural sin conductor y natural con conductor usan plantillas distintas', async () => {
      const activeByType = {
        RENTAL_CONTRACT_NATURAL: template('RENTAL_CONTRACT_NATURAL', 'tpl-nat'),
        RENTAL_CONTRACT_NATURAL_DRIVER: template('RENTAL_CONTRACT_NATURAL_DRIVER', 'tpl-nat-drv'),
      };
      const a = buildDeps({ activeByType });
      await a.handler.execute(command({ contractVariant: { holderType: 'NATURAL', withCompanyDriver: false } }));
      expect(a.rentals.formalizeContract).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'tpl-nat' }), fakeTx);

      const b = buildDeps({ activeByType });
      await b.handler.execute(command({ contractVariant: { holderType: 'NATURAL', withCompanyDriver: true } }));
      expect(b.rentals.formalizeContract).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'tpl-nat-drv' }), fakeTx);
    });

    it('si la empresa aun no cargo la plantilla de la combinacion, usa la generica y lo audita', async () => {
      const deps = buildDeps();

      await deps.handler.execute(command({ contractVariant: { holderType: 'NATURAL', withCompanyDriver: false } }));

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'tpl-active', contractVariant: 'NATURAL_NO_DRIVER' }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({ changes: expect.objectContaining({ templateFallbackUsed: true }) }),
        fakeTx,
      );
    });

    it('sin plantilla vigente para la combinacion ni generica: error que nombra la combinacion', async () => {
      const deps = buildDeps({ activeByType: {} });

      await expect(
        deps.handler.execute(command({ contractVariant: { holderType: 'LEGAL', withCompanyDriver: false } })),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'NO_ACTIVE_CONTRACT_TEMPLATE',
          detail: expect.stringContaining('persona juridica, sin conductor'),
        }),
      });
      expect(deps.rentals.formalizeContract).not.toHaveBeenCalled();
    });

    it('sin combinacion no registra contractVariant (clientes antiguos)', async () => {
      const deps = buildDeps();

      await deps.handler.execute(command());

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ contractVariant: undefined }),
        fakeTx,
      );
    });
  });

  describe('P0-03 opcion (a) - traslado del monto de la reserva a la garantia', () => {
    it('origen Reserva: garantia S/1000 con S/300 de reserva → credito 300, se cobra la diferencia 700, auditado', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource() });

      await deps.handler.execute(command({ depositAmount: '1000.00' }));

      expect(deps.rentals.findReservationCreditSource).toHaveBeenCalledWith('res-1', fakeTx);
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ depositAmount: '1000.00', reservationCreditAmount: '300.00' }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONTRACT_FORMALIZED',
          changes: expect.objectContaining({
            reservationId: 'res-1',
            reservationCreditApplied: true,
            reservationCreditReason: 'APPLIED',
            depositAmount: '1000.00',
            reservationCreditAmount: '300.00',
            amountCollected: '700.00',
          }),
        }),
        fakeTx,
      );
      const payment = deps.outboxRepository.publish.mock.calls.find((c) => c[0].eventType === 'PagoRegistrado.v1')![0];
      expect(payment.payload).toMatchObject({
        depositAmount: '1000.00',
        reservationCreditAmount: '300.00',
        amountCollected: '700.00',
      });
    });

    it('alquiler directo (sin reserva): no consulta reservas y cobra la garantia completa', async () => {
      const deps = buildDeps({ rental: fakeRental });

      await deps.handler.execute(command({ depositAmount: '800.00' }));

      expect(deps.rentals.findReservationCreditSource).not.toHaveBeenCalled();
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ depositAmount: '800.00', reservationCreditAmount: '0.00' }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          changes: expect.objectContaining({
            reservationCreditApplied: false,
            reservationCreditReason: 'NO_RESERVATION',
            amountCollected: '800.00',
          }),
        }),
        fakeTx,
      );
    });

    it('reserva con monto distinto del estandar (S/450): traslada S/450, no S/300', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource({ amount: '450.00' }) });

      await deps.handler.execute(command({ depositAmount: '800.00' }));

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ reservationCreditAmount: '450.00' }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({ changes: expect.objectContaining({ amountCollected: '350.00' }) }),
        fakeTx,
      );
    });

    it.each(['CANCELLED'])(
      'reserva %s (cancelada/no-show): no traslada nada y la garantia se cobra completa',
      async (status) => {
        const deps = buildDeps({ rental: reservationRental, reservation: reservationSource({ status }) });

        await deps.handler.execute(command({ depositAmount: '500.00' }));

        expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
          expect.objectContaining({ reservationCreditAmount: '0.00' }),
          fakeTx,
        );
        expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            changes: expect.objectContaining({
              reservationCreditApplied: false,
              reservationCreditReason: 'RESERVATION_NOT_ACTIVE',
              amountCollected: '500.00',
            }),
          }),
          fakeTx,
        );
      },
    );

    it('pago de la reserva nunca validado: no traslada', async () => {
      const deps = buildDeps({
        rental: reservationRental,
        reservation: reservationSource({ paymentValidatedAt: null }),
      });

      await deps.handler.execute(command({ depositAmount: '500.00' }));

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ reservationCreditAmount: '0.00' }),
        fakeTx,
      );
    });

    it('monto de reserva mayor que la garantia → 422 RESERVATION_EXCEEDS_GUARANTEE (ya no hay saldo a favor)', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource({ amount: '600.00' }) });

      await expect(deps.handler.execute(command({ depositAmount: '500.00' }))).rejects.toThrow(
        ReservationCreditExceedsGuaranteeError,
      );
      expect(deps.rentals.formalizeContract).not.toHaveBeenCalled();
    });

    it('reserva que cubre toda la garantia: no hay cobro, no exige comprobante', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource({ amount: '500.00' }) });

      await deps.handler.execute(command({ depositAmount: '500.00', payment: null }));

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ reservationCreditAmount: '500.00', reservationCreditExcess: '0.00', payment: undefined }),
        fakeTx,
      );
    });

    it('moneda de la garantia distinta de la de la reserva → RESERVATION_CREDIT_CURRENCY_MISMATCH', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource() });

      await expect(deps.handler.execute(command({ depositAmount: '500.00', depositCurrency: 'USD' }))).rejects.toThrow(
        ReservationCreditCurrencyMismatchError,
      );
      expect(deps.rentals.formalizeContract).not.toHaveBeenCalled();
    });

    it('idempotencia: formalizar dos veces no vuelve a trasladar (la segunda falla por estado y el credito se aplica una sola vez)', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource() });

      await deps.handler.execute(command({ depositAmount: '1000.00' }));
      expect(deps.rentals.formalizeContract).toHaveBeenCalledTimes(1);

      // El alquiler ya quedo en PENDING_DELIVERY: el reintento no llega a persistir.
      deps.rentals.findById.mockResolvedValue({ ...reservationRental, status: 'PENDING_DELIVERY', version: 5 });
      await expect(deps.handler.execute(command({ depositAmount: '1000.00' }))).rejects.toThrow(RentalStateConflictError);

      expect(deps.rentals.formalizeContract).toHaveBeenCalledTimes(1);
      const payments = deps.outboxRepository.publish.mock.calls.filter((c) => c[0].eventType === 'PagoRegistrado.v1');
      expect(payments).toHaveLength(1);
    });

    it('la reserva se lee dentro de la transaccion (no depende de la vista previa)', async () => {
      const deps = buildDeps({ rental: reservationRental, reservation: reservationSource() });

      await deps.handler.execute(command({ depositAmount: '1000.00' }));

      expect(deps.rentals.findReservationCreditSource).toHaveBeenCalledWith('res-1', fakeTx);
    });
  });

  describe('DEC-ALQ-COMPANY-DRIVER-004 - con conductor de la empresa no hay garantia', () => {
    const withDriver = { holderType: 'NATURAL', withCompanyDriver: true } as const;

    it('no exige ni cobra garantia: depositRequired=false, sin monto, y no publica PagoRegistrado', async () => {
      const deps = buildDeps({ activeByType: { RENTAL_CONTRACT_NATURAL_DRIVER: template('RENTAL_CONTRACT_NATURAL_DRIVER', 'tpl-nat-drv') } });

      const result = await deps.handler.execute(command({ contractVariant: withDriver }));

      expect(result.status).toBe('PENDING_DELIVERY');
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({
          depositRequired: false,
          depositAmount: '0.00',
          reservationCreditAmount: '0.00',
          reservationCreditExcess: '0.00',
          contractVariant: 'NATURAL_WITH_DRIVER',
        }),
        fakeTx,
      );
      expect(deps.outboxRepository.publish.mock.calls.map((c) => c[0].eventType)).toEqual(['ContratoFirmado.v1']);
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          changes: expect.objectContaining({ depositRequired: false, depositCurrency: null, amountCollected: '0.00' }),
        }),
        fakeTx,
      );
    });

    it('enviar garantia > 0 con conductor de la empresa → 422 DEPOSIT_NOT_APPLICABLE_WITH_COMPANY_DRIVER', async () => {
      const deps = buildDeps();

      await expect(
        deps.handler.execute(command({ contractVariant: withDriver, depositAmount: '500.00', depositCurrency: 'PEN' })),
      ).rejects.toMatchObject({ code: 'DEPOSIT_NOT_APPLICABLE_WITH_COMPANY_DRIVER', httpStatus: 422 });
      expect(deps.rentals.formalizeContract).not.toHaveBeenCalled();
    });

    it('reserva con credito pagado: sin saldo a favor, el monto queda sin aplicar solo en la auditoria', async () => {
      const deps = buildDeps({
        rental: reservationRental,
        reservation: reservationSource({ amount: '300.00' }),
        activeByType: { RENTAL_CONTRACT_LEGAL_DRIVER: template('RENTAL_CONTRACT_LEGAL_DRIVER', 'tpl-legal-drv') },
      });

      await deps.handler.execute(command({ contractVariant: { holderType: 'LEGAL', withCompanyDriver: true } }));

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({
          depositRequired: false,
          depositAmount: '0.00',
          reservationCreditAmount: '0.00',
          reservationCreditExcess: '0.00',
          currency: 'PEN',
        }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({ changes: expect.objectContaining({ unappliedReservationAmount: '300.00', reservationCreditApplied: false }) }),
        fakeTx,
      );
    });

    it('sin conductor de la empresa la garantia sigue siendo obligatoria (400 INVALID_DEPOSIT_AMOUNT)', async () => {
      const deps = buildDeps();

      await expect(
        deps.handler.execute(
          new FormalizeContractCommand('rent-500', 'uid-1', 'comp-1', 'branch-1', 4, 'doc', undefined, undefined, undefined, {
            holderType: 'NATURAL',
            withCompanyDriver: false,
          }),
        ),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'INVALID_DEPOSIT_AMOUNT' }) });
    });
  });

  describe('Decision 8 - comprobante del cobro y garantia exigida (22-oct-2026)', () => {
    const withMin = (extra: Partial<RentalRecord> = {}): RentalRecord => ({ ...fakeRental, vehicleDepositMinimum: 500, ...extra });

    it('sin payment y con cobro → 422 PAYMENT_PROOF_REQUIRED', async () => {
      const deps = buildDeps();
      await expect(deps.handler.execute(command({ payment: null }))).rejects.toThrow(GuaranteePaymentProofRequiredError);
      expect(deps.rentals.formalizeContract).not.toHaveBeenCalled();
    });

    it('transferencia sin comprobante ni nº de operacion → PAYMENT_PROOF_REQUIRED', async () => {
      const deps = buildDeps();
      await expect(
        deps.handler.execute(
          command({ payment: { method: 'TRANSFERENCIA', payerName: 'Luis', payerIsExternalAgent: false, externalAgentVerified: false } }),
        ),
      ).rejects.toThrow(GuaranteePaymentProofRequiredError);
    });

    it('agente externo sin verificacion adicional → 422 EXTERNAL_AGENT_VERIFICATION_REQUIRED', async () => {
      const deps = buildDeps();
      await expect(
        deps.handler.execute(
          command({
            payment: {
              method: 'EFECTIVO',
              operationNumber: 'R-1',
              payerName: 'Agente',
              payerDocumentNumber: '44556677',
              payerIsExternalAgent: true,
              externalAgentVerified: false,
            },
          }),
        ),
      ).rejects.toThrow(ExternalAgentVerificationRequiredError);
    });

    it('agente externo verificado: guarda quien verifico y lo audita', async () => {
      const deps = buildDeps();
      await deps.handler.execute(
        command({
          payment: {
            method: 'EFECTIVO',
            operationNumber: 'R-1',
            payerName: 'Agente',
            payerDocumentNumber: '44556677',
            payerIsExternalAgent: true,
            externalAgentVerified: true,
          },
        }),
      );
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({
          payment: expect.objectContaining({ payerIsExternalAgent: true, externalAgentVerifiedBy: 'uid-1', amount: '500.00' }),
        }),
        fakeTx,
      );
    });

    it('comprobante que no existe o no es PAYMENT_VOUCHER → GUARANTEE_VOUCHER_NOT_FOUND', async () => {
      const deps = buildDeps({ voucher: null });
      await expect(
        deps.handler.execute(
          command({
            payment: {
              method: 'YAPE',
              operationNumber: 'Y-1',
              payerName: 'Luis',
              payerIsExternalAgent: false,
              externalAgentVerified: false,
              voucherDocumentId: 'doc-x',
            },
          }),
        ),
      ).rejects.toThrow(GuaranteeVoucherNotFoundError);
    });

    it('garantia menor a la tarifa de Flota → 422 INVALID_DEPOSIT_AMOUNT', async () => {
      const deps = buildDeps({ rental: withMin() });
      await expect(deps.handler.execute(command({ depositAmount: '400.00' }))).rejects.toThrow(GuaranteeBelowRequiredError);
    });

    it('sin depositAmount usa la tarifa de Flota', async () => {
      const deps = buildDeps({ rental: withMin() });
      await deps.handler.execute(
        new FormalizeContractCommand(
          'rent-500',
          'uid-1',
          'comp-1',
          'branch-1',
          4,
          'doc',
          undefined,
          undefined,
          undefined,
          undefined,
          {
            method: 'EFECTIVO',
            operationNumber: 'R-2',
            payerName: 'Luis',
            payerIsExternalAgent: false,
            externalAgentVerified: false,
          },
          true,
          {
            method: 'EFECTIVO',
            amount: '500.00',
            voucherDocumentId: 'doc-rent-voucher',
          },
        ),
      );
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({ depositAmount: '500.00', currency: 'PEN' }),
        fakeTx,
      );
    });

    it('DOUBLE_DEPOSIT exige el doble de la tarifa de Flota', async () => {
      const notaryEvaluation = { result: 'DOUBLE_DEPOSIT' } as any;
      const deps = buildDeps({ rental: withMin({ notaryEvaluation }) });
      await expect(deps.handler.execute(command({ depositAmount: '500.00' }))).rejects.toThrow(GuaranteeBelowRequiredError);
      await deps.handler.execute(command({ depositAmount: '1000.00' }));
      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(expect.objectContaining({ depositAmount: '1000.00' }), fakeTx);
    });

    it('tercera via sin documento de responsabilidad → 422 RESPONSIBILITY_DOCUMENT_REQUIRED; con documento formaliza', async () => {
      const notaryEvaluation = { result: 'THIRD_PATH_ELIGIBLE' } as any;
      const without = buildDeps({ rental: withMin({ notaryEvaluation }), responsibilityDocs: 0 });
      await expect(without.handler.execute(command({ depositAmount: '500.00' }))).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'RESPONSIBILITY_DOCUMENT_REQUIRED' }),
      });
      const withDoc = buildDeps({ rental: withMin({ notaryEvaluation }), responsibilityDocs: 1 });
      await withDoc.handler.execute(command({ depositAmount: '500.00' }));
      expect(withDoc.rentals.formalizeContract).toHaveBeenCalled();
    });
  });

  describe('C5 - huella fisica en papel registrada y auditada', () => {
    const withMin = (extra: Partial<RentalRecord> = {}): RentalRecord => ({ ...fakeRental, vehicleDepositMinimum: 500, ...extra });

    it('formaliza con fingerprintTaken=true, persiste los datos de marcado y audita', async () => {
      const deps = buildDeps({ rental: withMin() });
      await deps.handler.execute(
        new FormalizeContractCommand(
          'rent-500',
          'uid-operador-1',
          'comp-1',
          'branch-1',
          4,
          'doc-ref-1',
          '500.00',
          'PEN',
          undefined,
          undefined,
          {
            method: 'EFECTIVO',
            operationNumber: 'REC-123',
            payerName: 'Cliente Juan',
            payerIsExternalAgent: false,
            externalAgentVerified: false,
          },
          true,
          {
            method: 'EFECTIVO',
            amount: '500.00',
            voucherDocumentId: 'doc-rent-voucher',
          },
        ),
      );

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({
          fingerprintTaken: true,
          fingerprintMarkedBy: 'uid-operador-1',
          fingerprintMarkedAt: expect.any(Date),
        }),
        fakeTx,
      );

      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONTRACT_FORMALIZED',
          changes: expect.objectContaining({
            fingerprintTaken: true,
            fingerprintMarkedBy: 'uid-operador-1',
            fingerprintMarkedAt: expect.any(String),
          }),
        }),
        fakeTx,
      );
    });

    it('permite fingerprintTaken=false pero queda registrado y auditado (no es biometria)', async () => {
      const deps = buildDeps({ rental: withMin() });
      await deps.handler.execute(
        new FormalizeContractCommand(
          'rent-500',
          'uid-operador-2',
          'comp-1',
          'branch-1',
          4,
          'doc-ref-2',
          '500.00',
          'PEN',
          undefined,
          undefined,
          {
            method: 'EFECTIVO',
            operationNumber: 'REC-124',
            payerName: 'Cliente Pedro',
            payerIsExternalAgent: false,
            externalAgentVerified: false,
          },
          false,
          {
            method: 'EFECTIVO',
            amount: '500.00',
            voucherDocumentId: 'doc-rent-voucher',
          },
        ),
      );

      expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
        expect.objectContaining({
          fingerprintTaken: false,
          fingerprintMarkedBy: 'uid-operador-2',
          fingerprintMarkedAt: expect.any(Date),
        }),
        fakeTx,
      );

      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CONTRACT_FORMALIZED',
          changes: expect.objectContaining({
            fingerprintTaken: false,
            fingerprintMarkedBy: 'uid-operador-2',
          }),
        }),
        fakeTx,
      );
    });

    describe('TAREA 4 (Ola 2): dos pagos independientes (alquiler y garantía) y cuenta bancaria destino', () => {
      it('TRANSFERENCIA sin cuenta bancaria destino -> formaliza (el sistema no pide cuenta, solo comprobante)', async () => {
        const deps = buildDeps({ rental: withMin() });
        (deps.rentals.findRentalDocumentById as jest.Mock).mockResolvedValue({ id: 'doc-voucher-1', documentType: 'PAYMENT_VOUCHER' });
        await deps.handler.execute(
            new FormalizeContractCommand(
              'rent-500',
              'uid-1',
              'comp-1',
              'branch-1',
              4,
              'doc-1',
              '500.00',
              'PEN',
              undefined,
              undefined,
              {
                method: 'TRANSFERENCIA',
                operationNumber: 'OP-9988',
                payerName: 'Pedro Perez',
                payerIsExternalAgent: false,
                externalAgentVerified: false,
                voucherDocumentId: 'doc-voucher-1',
              },
              true,
              { method: 'EFECTIVO', amount: '450.00', operationNumber: 'REC-001', voucherDocumentId: 'doc-voucher-1' },
            ),
        );
        expect(deps.rentals.formalizeContract).toHaveBeenCalled();
      });

      it('TRANSFERENCIA y pago independiente de alquiler -> guarda ambos pagos sin cuenta destino', async () => {
        const deps = buildDeps({ rental: withMin() });
        (deps.rentals.findRentalDocumentById as jest.Mock).mockResolvedValue({ id: 'doc-voucher-1', documentType: 'PAYMENT_VOUCHER' });
        await deps.handler.execute(
          new FormalizeContractCommand(
            'rent-500',
            'uid-1',
            'comp-1',
            'branch-1',
            4,
            'doc-1',
            '500.00',
            'PEN',
            undefined,
            undefined,
            {
              method: 'TRANSFERENCIA',
              operationNumber: 'OP-9988',
              payerName: 'Pedro Perez',
              payerIsExternalAgent: false,
              externalAgentVerified: false,
              voucherDocumentId: 'doc-voucher-1',
            },
            true,
            {
              method: 'EFECTIVO',
              amount: '450.00',
              operationNumber: 'REC-001',
              voucherDocumentId: 'doc-voucher-1',
            },
          ),
        );

        expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
          expect.objectContaining({
            depositAmount: '500.00',
            payment: expect.objectContaining({
              method: 'TRANSFERENCIA',
            }),
            rentPayment: expect.objectContaining({
              method: 'EFECTIVO',
              amount: '450.00',
            }),
          }),
          fakeTx,
        );
      });

      describe('DEC-ALQ-RESERVA-ANTICIPO-001 (7-dic-2026): reserva como anticipo íntegro de la garantía', () => {
        it('caso 1: reserva 300, garantía 800, alquiler 300 -> garantía a cobrar 500, alquiler exigido 300 completo, reservationCreditAmount=300 y rentPayment independiente', async () => {
          const deps = buildDeps({
            rental: {
              ...reservationRental,
              vehicleDepositMinimum: 800,
              startAt: new Date('2026-10-01T10:00:00Z'),
              expectedEndAt: new Date('2026-10-04T10:00:00Z'), // 3 días x 100 = 300
            },
            reservation: reservationSource({ amount: '300.00' }),
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({
            id: 'veh-1',
            dailyRate: 100,
            rateNormal: 100,
          });

          // Si intenta descontar la reserva del alquiler (enviar 200 en vez de 300), falla con 422 INVALID_RENT_AMOUNT
          await expect(
            deps.handler.execute(
              command({
                depositAmount: '800.00',
                rentPayment: { method: 'EFECTIVO', amount: '200.00', voucherDocumentId: 'doc-rent-voucher' },
              }),
            ),
          ).rejects.toMatchObject({ code: 'INVALID_RENT_AMOUNT', httpStatus: 422 });

          await deps.handler.execute(
            command({
              depositAmount: '800.00',
              rentPayment: { method: 'EFECTIVO', amount: '300.00', operationNumber: 'REC-ALQ-300', voucherDocumentId: 'doc-voucher-1' },
            }),
          );

          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({
              depositAmount: '800.00',
              reservationCreditAmount: '300.00',
              reservationCreditExcess: '0.00',
              payment: expect.objectContaining({ amount: '500.00' }),
              rentPayment: expect.objectContaining({ amount: '300.00', operationNumber: 'REC-ALQ-300' }),
            }),
            fakeTx,
          );
          expect(deps.rentals.formalizeContract).not.toHaveBeenCalledWith(
            expect.objectContaining({ reservationCreditTarget: expect.anything() }),
            expect.anything(),
          );
        });

        it('caso 2: alquiler directo (sin reserva) -> garantía completa a cobrar y alquiler completo', async () => {
          const deps = buildDeps({
            rental: {
              ...fakeRental,
              reservationId: null,
              vehicleDepositMinimum: 800,
              startAt: new Date('2026-10-01T10:00:00Z'),
              expectedEndAt: new Date('2026-10-04T10:00:00Z'),
            },
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({
            id: 'veh-1',
            dailyRate: 100,
            rateNormal: 100,
          });

          await deps.handler.execute(
            command({
              depositAmount: '800.00',
              rentPayment: { method: 'EFECTIVO', amount: '300.00', voucherDocumentId: 'doc-rent-voucher' },
            }),
          );

          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({
              depositAmount: '800.00',
              reservationCreditAmount: '0.00',
              payment: expect.objectContaining({ amount: '800.00' }),
              rentPayment: expect.objectContaining({ amount: '300.00' }),
            }),
            fakeTx,
          );
        });

        it('N17: alquiler directo sin fechas factura los días de la cotización (2 días x 300 = 600) y rechaza menos', async () => {
          const deps = buildDeps({
            rental: {
              ...fakeRental,
              reservationId: null,
              inquiryId: 'inq-1',
              vehicleDepositMinimum: 800,
              startAt: null,
              expectedEndAt: null,
            },
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({ id: 'veh-1', dailyRate: 300, rateNormal: 300 });
          (deps.rentals.findInquiryForRental as jest.Mock).mockResolvedValue({
            id: 'inq-1',
            quotations: [{ id: 'q-1', vehicleId: 'veh-1', estimatedDays: 2, validUntil: new Date(), createdAt: new Date() }],
          });

          // Con 1 día (300) falla: el alquiler exigido es 600.
          await expect(
            deps.handler.execute(
              command({
                depositAmount: '800.00',
                rentPayment: { method: 'EFECTIVO', amount: '300.00', voucherDocumentId: 'doc-rent-voucher' },
              }),
            ),
          ).rejects.toMatchObject({ code: 'INVALID_RENT_AMOUNT', httpStatus: 422 });

          await deps.handler.execute(
            command({
              depositAmount: '800.00',
              rentPayment: { method: 'EFECTIVO', amount: '600.00', voucherDocumentId: 'doc-rent-voucher' },
            }),
          );
          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({ rentPayment: expect.objectContaining({ amount: '600.00' }) }),
            fakeTx,
          );
        });

        it('caso 3: doble depósito (reserva 300, base 900) -> garantía exigida 1800, a cobrar 1500', async () => {
          const deps = buildDeps({
            rental: {
              ...reservationRental,
              vehicleDepositMinimum: 900,
              notaryEvaluation: {
                id: 'ne-dbl',
                rentalId: 'rent-500',
                policyVersion: 1,
                result: 'DOUBLE_DEPOSIT',
                reason: 'Sin notaría',
                evaluatedAt: new Date('2026-10-01T09:00:00Z'),
                approvedBy: null,
                justification: null,
              },
              startAt: new Date('2026-10-01T10:00:00Z'),
              expectedEndAt: new Date('2026-10-04T10:00:00Z'),
            },
            reservation: reservationSource({ amount: '300.00' }),
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({
            id: 'veh-1',
            dailyRate: 100,
            rateNormal: 100,
          });

          await deps.handler.execute(
            new FormalizeContractCommand(
              'rent-500',
              'uid-1',
              'comp-1',
              'branch-1',
              4,
              'doc-ref-001',
              undefined,
              undefined,
              undefined,
              undefined,
              {
                method: 'EFECTIVO',
                operationNumber: 'REC-DBL-1500',
                payerName: 'Luis Vargas',
                payerIsExternalAgent: false,
                externalAgentVerified: false,
              },
              true,
              { method: 'EFECTIVO', amount: '300.00', voucherDocumentId: 'doc-rent-voucher' },
            ),
          );

          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({
              depositAmount: '1800.00',
              reservationCreditAmount: '300.00',
              payment: expect.objectContaining({ amount: '1500.00' }),
              rentPayment: expect.objectContaining({ amount: '300.00' }),
            }),
            fakeTx,
          );
        });

        it('caso 4: reserva cubre 100% de la garantía (300/300) -> garantía a cobrar 0 sin comprobante; alquiler igual se exige completo', async () => {
          const deps = buildDeps({
            rental: {
              ...reservationRental,
              vehicleDepositMinimum: 300,
              startAt: new Date('2026-10-01T10:00:00Z'),
              expectedEndAt: new Date('2026-10-04T10:00:00Z'),
            },
            reservation: reservationSource({ amount: '300.00' }),
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({
            id: 'veh-1',
            dailyRate: 100,
            rateNormal: 100,
          });

          // Sin pago de alquiler -> 422 RENT_PAYMENT_REQUIRED
          await expect(
            deps.handler.execute(
              command({
                depositAmount: '300.00',
                payment: null,
                rentPayment: null,
              }),
            ),
          ).rejects.toMatchObject({ code: 'RENT_PAYMENT_REQUIRED', httpStatus: 422 });

          // Con alquiler completo y sin comprobante de garantía -> OK
          await deps.handler.execute(
            command({
              depositAmount: '300.00',
              payment: null,
              rentPayment: { method: 'EFECTIVO', amount: '300.00', voucherDocumentId: 'doc-rent-voucher' },
            }),
          );

          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({
              depositAmount: '300.00',
              reservationCreditAmount: '300.00',
              payment: undefined,
              rentPayment: expect.objectContaining({ amount: '300.00' }),
            }),
            fakeTx,
          );
        });

        it('caso 5a: conductor de la empresa con reserva (alquiler 500, reserva 300) -> sin garantía, alquiler exigido = 200', async () => {
          const deps = buildDeps({
            rental: {
              ...reservationRental,
              vehicleDepositMinimum: 800,
              startAt: new Date('2026-10-01T10:00:00Z'),
              expectedEndAt: new Date('2026-10-06T10:00:00Z'), // 5 días x 100 = 500
            },
            reservation: reservationSource({ amount: '300.00' }),
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({
            id: 'veh-1',
            dailyRate: 100,
            rateNormal: 100,
          });

          // 150 < 200 exigidos -> 422 INVALID_RENT_AMOUNT
          await expect(
            deps.handler.execute(
              command({
                contractVariant: { holderType: 'NATURAL', withCompanyDriver: true },
                payment: null,
                rentPayment: { method: 'EFECTIVO', amount: '150.00', voucherDocumentId: 'doc-rent-voucher' },
              }),
            ),
          ).rejects.toMatchObject({ code: 'INVALID_RENT_AMOUNT', httpStatus: 422 });

          await deps.handler.execute(
            command({
              contractVariant: { holderType: 'NATURAL', withCompanyDriver: true },
              payment: null,
              rentPayment: { method: 'EFECTIVO', amount: '200.00', voucherDocumentId: 'doc-rent-voucher' },
            }),
          );

          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({
              depositRequired: false,
              depositAmount: '0.00',
              reservationCreditAmount: '0.00',
              reservationCreditExcess: '0.00',
              payment: undefined,
              rentPayment: expect.objectContaining({ amount: '200.00' }),
            }),
            fakeTx,
          );
          expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
            expect.objectContaining({
              action: 'CONTRACT_FORMALIZED',
              changes: expect.objectContaining({
                reservationCreditAppliedToRent: '300.00',
                reservationCreditUnapplied: '0.00',
              }),
            }),
            fakeTx,
          );
        });

        it('caso 5b: conductor de la empresa con crédito mayor que el alquiler (alquiler 200, reserva 300) -> exigido 0, sin saldo a favor y sobrante auditado en reservationCreditUnapplied', async () => {
          const deps = buildDeps({
            rental: {
              ...reservationRental,
              vehicleDepositMinimum: 800,
              startAt: new Date('2026-10-01T10:00:00Z'),
              expectedEndAt: new Date('2026-10-03T10:00:00Z'), // 2 días x 100 = 200
            },
            reservation: reservationSource({ amount: '300.00' }),
          });
          (deps.rentals.findVehicleById as jest.Mock).mockResolvedValue({
            id: 'veh-1',
            dailyRate: 100,
            rateNormal: 100,
          });

          await deps.handler.execute(
            command({
              contractVariant: { holderType: 'NATURAL', withCompanyDriver: true },
              payment: null,
              rentPayment: null,
            }),
          );

          expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
            expect.objectContaining({
              depositRequired: false,
              depositAmount: '0.00',
              reservationCreditExcess: '0.00',
              payment: undefined,
              rentPayment: undefined,
            }),
            fakeTx,
          );
          expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
            expect.objectContaining({
              action: 'CONTRACT_FORMALIZED',
              changes: expect.objectContaining({
                reservationCreditAppliedToRent: '200.00',
                reservationCreditUnapplied: '100.00',
              }),
            }),
            fakeTx,
          );
        });

        it('caso 8: enviar reservationCreditTarget en el body de FormalizeContractDto es rechazado con 400 por ValidationPipe global (forbidNonWhitelisted)', async () => {
          const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
          const body = {
            companyId: '11111111-1111-4111-8111-111111111111',
            branchId: '22222222-2222-4222-8222-222222222222',
            documentRef: 'doc-ref-001',
            fingerprintTaken: true,
            depositAmount: '800.00',
            depositCurrency: 'PEN',
            rentPayment: { method: 'EFECTIVO', amount: '300.00', voucherDocumentId: 'doc-rent-voucher' },
            reservationCreditTarget: 'RENT',
          };

          await expect(
            pipe.transform(body, { type: 'body', metatype: FormalizeContractDto }),
          ).rejects.toThrow(BadRequestException);

          try {
            await pipe.transform(body, { type: 'body', metatype: FormalizeContractDto });
          } catch (err) {
            expect((err as BadRequestException).getStatus()).toBe(400);
            expect((err as BadRequestException).getResponse()).toMatchObject({
              statusCode: 400,
              message: expect.arrayContaining([expect.stringContaining('reservationCreditTarget')]),
            });
          }
        });
      });

      it('pago de alquiler sin voucher (cualquier medio) -> 422 PAYMENT_PROOF_REQUIRED y no formaliza', async () => {
        const deps = buildDeps();
        const error = await deps.handler
          .execute(command({ rentPayment: { method: 'EFECTIVO', amount: '500.00', operationNumber: 'REC-1' } }))
          .catch((e) => e);
        expect(error).toBeInstanceOf(RentPaymentProofRequiredError);
        expect(error.extra).toEqual({ missing: ['voucherDocumentId'] });
        expect(deps.rentals.formalizeContract).not.toHaveBeenCalled();
      });

      it('pago de alquiler por TRANSFERENCIA sin nº de operacion ni voucher -> lista ambos faltantes', async () => {
        const deps = buildDeps();
        const error = await deps.handler
          .execute(command({ rentPayment: { method: 'TRANSFERENCIA', amount: '500.00' } }))
          .catch((e) => e);
        expect(error.extra).toEqual({ missing: ['operationNumber', 'voucherDocumentId'] });
      });

      it('rentPayment obligatorio: formalizar sin rentPayment lanza 422 RENT_PAYMENT_REQUIRED', async () => {
        const deps = buildDeps();
        await expect(
          deps.handler.execute(command({ rentPayment: null })),
        ).rejects.toMatchObject({
          code: 'RENT_PAYMENT_REQUIRED',
        });
      });

      it('monto menor al exigido: rentPayment menor a la tarifa diaria calculada lanza 422 INVALID_RENT_AMOUNT', async () => {
        const deps = buildDeps();
        await expect(
          deps.handler.execute(command({ rentPayment: { method: 'EFECTIVO', amount: '10.00', voucherDocumentId: 'doc-rent-voucher' } })),
        ).rejects.toMatchObject({
          code: 'INVALID_RENT_AMOUNT',
        });
      });

      it('alquiler por TRANSFERENCIA con campos de cuenta destino enviados por un cliente viejo: se ignoran y no se guardan', async () => {
        const deps = buildDeps();
        await deps.handler.execute(
          command({
            rentPayment: {
              method: 'TRANSFERENCIA',
              amount: '500.00',
              operationNumber: 'OP-ALQ-1',
              voucherDocumentId: 'doc-rent-voucher',
              destinationBankAccountId: 'acc-not-found',
            },
          }),
        );
        const saved = (deps.rentals.formalizeContract as jest.Mock).mock.calls[0][0];
        expect(saved.rentPayment).not.toHaveProperty('destinationBankAccountId');
        expect(saved.rentPayment).not.toHaveProperty('destinationBankName');
        expect(saved.rentPayment).not.toHaveProperty('destinationAccountNumber');
      });

      it('conductor de la empresa: no cobra garantia pero exige y cobra el alquiler', async () => {
        const deps = buildDeps();
        const cmd = command({
          contractVariant: { holderType: 'NATURAL', withCompanyDriver: true },
          rentPayment: {
            method: 'EFECTIVO',
            amount: '500.00',
            voucherDocumentId: 'doc-rent-voucher',
          },
        });

        const result = await deps.handler.execute(cmd);
        expect(result.status).toBe('PENDING_DELIVERY');
        expect(deps.rentals.formalizeContract).toHaveBeenCalledWith(
          expect.objectContaining({
            depositRequired: false,
            depositAmount: '0.00',
            rentPayment: expect.objectContaining({
              method: 'EFECTIVO',
              amount: '500.00',
            }),
          }),
          fakeTx,
        );
      });
    });
  });
});
