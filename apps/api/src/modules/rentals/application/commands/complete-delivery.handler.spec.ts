import { CompleteDeliveryHandler } from './complete-delivery.handler';
import { CompleteDeliveryCommand } from './complete-delivery.command';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { FleetVehicleRepositoryPort } from '../../../fleet/application/ports/fleet-vehicle-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import {
  AlcoholTestRequiredError,
  AlcoholTestUnfavorableError,
  ExpectedEndDateRequiredError,
  MissingDeliveryEvidenceError,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import { RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { RentalCreationGuard } from '../services/rental-creation.guard';
import { VehicleNotAvailableForRentalError } from '../../domain/rental-errors';
import { testRole } from '../../../users/testing/role-fixtures';
import { VehicleDocumentExpiredError } from '../../../fleet/domain/fleet-errors';

const NOW = new Date('2026-10-05T15:00:00Z');

describe('CompleteDeliveryHandler', () => {
  const fakeRental: RentalRecord = {
    id: 'rent-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    inquiryId: null,
    reservationId: null,
    customerId: 'cust-1',
    customerName: 'Maria Lopez',
    customerDocNumber: '87654321',
    vehicleId: 'veh-1',
    vehiclePlate: 'XYZ-789',
    vehicleBrand: 'Nissan',
    vehicleModel: 'Versa',
    vehicleDepositMinimum: null,
    planCode: 'NORMAL',
    status: 'PENDING_DELIVERY',
    startAt: null,
    expectedEndAt: new Date(Date.now() + 86400000),
    alcoholTestResult: 'FAVORABLE',
    createdAt: new Date(),
    createdBy: 'uid-user',
    updatedAt: new Date(),
    updatedBy: 'uid-user',
    version: 4,
    contract: {
      id: 'cont-1',
      rentalId: 'rent-1',
      templateId: 'tpl-1',
      documentRef: 'CONTRATO-rent-1',
      status: 'SIGNED',
      signedAt: new Date(),
      correlativeNumber: 'LIMA-000001',
      sequenceNumber: 1,
      printCount: 1,
      isVoided: false,
      voidReason: null,
      voidedBy: null,
      voidedAt: null,
      createdAt: new Date(),
    },
  };

  const fakeTx = {} as any;

  function buildDeps() {
    const rentals = {
      findById: jest.fn().mockResolvedValue(fakeRental),
      completeDelivery: jest.fn().mockResolvedValue({
        ...fakeRental,
        status: 'ACTIVE',
        startAt: new Date(),
        version: 5,
      }),
      findVehicleById: jest.fn().mockResolvedValue({
        id: 'veh-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'branch-1',
        plate: 'XYZ-789',
        brand: 'Nissan',
        model: 'Versa',
        status: 'AVAILABLE',
      }),
      findInquiryForRental: jest.fn().mockResolvedValue({
        id: 'inq-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'branch-1',
        customerId: 'cust-1',
        status: 'CONVERTIDA',
        quotations: [{ id: 'q-1', vehicleId: 'veh-1', estimatedDays: 3, validUntil: new Date(), createdAt: new Date() }],
      }),
      hasBlockingVehicleCommitment: jest.fn().mockResolvedValue(false),
    } as unknown as jest.Mocked<RentalRepositoryPort>;

    const fleetVehicles = {
      updateStatus: jest.fn().mockResolvedValue({} as any),
    } as unknown as jest.Mocked<FleetVehicleRepositoryPort>;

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

    const auditRepository: jest.Mocked<AuditEventRepositoryPort> = {
      recordLoginAttempt: jest.fn(),
      recordWorkContextSelection: jest.fn(),
      recordReservationEvent: jest.fn(),
      recordInquiryEvent: jest.fn(),
      recordAdminEvent: jest.fn(),
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
      recordIncidentEvent: jest.fn(),
      recordRecruitmentEvent: jest.fn(),
      recordHrAdministrationEvent: jest.fn(),
    };

    const outboxRepository: jest.Mocked<OutboxEventRepositoryPort> = {
      publish: jest.fn().mockResolvedValue(undefined),
    };

    const evidenceRepository = {
      record: jest.fn(),
      list: jest.fn(),
      countByType: jest.fn().mockResolvedValue({ photos: 35, videos: 3 }),
    } as unknown as jest.Mocked<RentalEvidenceRepositoryPort>;

    const clock: ClockPort = { now: () => NOW };
    const creationGuard = new RentalCreationGuard(rentals, clock);

    return {
      clock,
      creationGuard,
      rentals,
      fleetVehicles,
      workContext,
      matrixAuth,
      transactionManager,
      auditRepository,
      outboxRepository,
      evidenceRepository,
    };
  }

  it('completa entrega exitosamente con 35 fotos y 3 videos (BR-INS-003/004) y actualiza vehiculo a RENTED', async () => {
    const deps = buildDeps();
    const handler = new CompleteDeliveryHandler(
      deps.rentals,
      deps.fleetVehicles,
      deps.workContext,
      deps.matrixAuth,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      deps.evidenceRepository,
      deps.creationGuard,
      deps.clock,
    );

    const result = await handler.execute(
      new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 3),
    );

    expect(result.status).toBe('ACTIVE');
    expect(deps.fleetVehicles.updateStatus).toHaveBeenCalledWith(
      'veh-1',
      { organizationId: 'org-1', operatingCompanyId: 'comp-1' },
      'RENTED',
    );
    expect(deps.outboxRepository.publish).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'EntregaCompletada.v1' }),
      fakeTx,
    );
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELIVERY_COMPLETED' }),
      fakeTx,
    );
  });

  it('rechaza con MissingDeliveryEvidenceError si faltan fotos (minimo 35)', async () => {
    const deps = buildDeps();
    deps.evidenceRepository.countByType.mockResolvedValueOnce({ photos: 30, videos: 3 });
    const handler = new CompleteDeliveryHandler(
      deps.rentals,
      deps.fleetVehicles,
      deps.workContext,
      deps.matrixAuth,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      deps.evidenceRepository,
      deps.creationGuard,
      deps.clock,
    );

    await expect(
      handler.execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 30, 3)),
    ).rejects.toThrow(MissingDeliveryEvidenceError);
  });

  it('rechaza con MissingDeliveryEvidenceError si faltan videos (minimo 3)', async () => {
    const deps = buildDeps();
    deps.evidenceRepository.countByType.mockResolvedValueOnce({ photos: 35, videos: 2 });
    const handler = new CompleteDeliveryHandler(
      deps.rentals,
      deps.fleetVehicles,
      deps.workContext,
      deps.matrixAuth,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      deps.evidenceRepository,
      deps.creationGuard,
      deps.clock,
    );

    await expect(
      handler.execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 2)),
    ).rejects.toThrow(MissingDeliveryEvidenceError);
  });

  it('rechaza si el alquiler no se encuentra en PENDING_DELIVERY', async () => {
    const deps = buildDeps();
    deps.rentals.findById.mockResolvedValueOnce({ ...fakeRental, status: 'CONTRACTING' });

    const handler = new CompleteDeliveryHandler(
      deps.rentals,
      deps.fleetVehicles,
      deps.workContext,
      deps.matrixAuth,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      deps.evidenceRepository,
      deps.creationGuard,
      deps.clock,
    );

    await expect(
      handler.execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 3)),
    ).rejects.toThrow(RentalStateConflictError);
  });

  describe('fechas de alquiler directo vs reserva (BR-CON-002)', () => {
    const build = (deps: ReturnType<typeof buildDeps>) =>
      new CompleteDeliveryHandler(
        deps.rentals,
        deps.fleetVehicles,
        deps.workContext,
        deps.matrixAuth,
        deps.transactionManager,
        deps.auditRepository,
        deps.outboxRepository,
        deps.evidenceRepository,
        deps.creationGuard,
        deps.clock,
      );
    const run = (deps: ReturnType<typeof buildDeps>) =>
      build(deps).execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4));

    it('alquiler de Consulta: startAt = ahora y expectedEndAt = startAt + dias de la cotizacion', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({ ...fakeRental, inquiryId: 'inq-1', expectedEndAt: null });

      await run(deps);

      expect(deps.rentals.completeDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ startAt: NOW, expectedEndAt: new Date('2026-10-08T15:00:00Z') }),
        fakeTx,
      );
      expect(deps.rentals.hasBlockingVehicleCommitment).toHaveBeenCalledWith(
        'veh-1',
        'org-1',
        NOW,
        new Date('2026-10-08T15:00:00Z'),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          changes: expect.objectContaining({ startAt: expect.any(String) }),
        }),
        fakeTx,
      );
    });

    it('alquiler de origen Reserva conserva las fechas acordadas: no se envia startAt/expectedEndAt ni se re-chequea disponibilidad', async () => {
      const deps = buildDeps();
      const agreedStart = new Date('2026-10-20T14:00:00Z');
      deps.rentals.findById.mockResolvedValue({
        ...fakeRental,
        reservationId: 'res-1',
        startAt: agreedStart,
        expectedEndAt: new Date('2026-10-22T14:00:00Z'),
      });

      await run(deps);

      const input = deps.rentals.completeDelivery.mock.calls[0][0];
      expect(input.startAt).toBeUndefined();
      expect(input.expectedEndAt).toBeUndefined();
      expect(deps.rentals.hasBlockingVehicleCommitment).not.toHaveBeenCalled();
    });

    it('alquiler directo sin consulta: startAt = ahora y conserva expectedEndAt existente', async () => {
      const deps = buildDeps();
      const existingEnd = new Date('2026-10-09T15:00:00Z');
      deps.rentals.findById.mockResolvedValue({ ...fakeRental, expectedEndAt: existingEnd });

      await run(deps);

      expect(deps.rentals.completeDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ startAt: NOW, expectedEndAt: existingEnd }),
        fakeTx,
      );
    });

    it('re-chequea disponibilidad: solape -> VEHICLE_NOT_AVAILABLE y no completa la entrega ni cambia el vehiculo', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({ ...fakeRental, inquiryId: 'inq-1', expectedEndAt: null });
      deps.rentals.hasBlockingVehicleCommitment.mockResolvedValueOnce(true);

      await expect(run(deps)).rejects.toBeInstanceOf(VehicleNotAvailableForRentalError);
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
      expect(deps.fleetVehicles.updateStatus).not.toHaveBeenCalled();
    });
  });

  describe('DEC-ALQ-DRIVERRATE-002 (Respuestas 2026-10-20 #2): tarifa del conductor de la empresa obligatoria para completar la entrega', () => {
    const withDriver = (rate: string | null | undefined): RentalRecord =>
      ({
        ...fakeRental,
        companyDriverDailyRate: rate,
        contract: { id: 'c', rentalId: 'rent-1', templateId: null, documentRef: 'd', status: 'SIGNED', signedAt: null, contractVariant: 'NATURAL_WITH_DRIVER', correlativeNumber: 'LIMA-000001', sequenceNumber: 1, isVoided: false, createdAt: new Date() },
      }) as unknown as RentalRecord;
    const run = (deps: ReturnType<typeof buildDeps>) =>
      new CompleteDeliveryHandler(
        deps.rentals,
        deps.fleetVehicles,
        deps.workContext,
        deps.matrixAuth,
        deps.transactionManager,
        deps.auditRepository,
        deps.outboxRepository,
        deps.evidenceRepository,
        deps.creationGuard,
        deps.clock,
      ).execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 3));

    it.each([[null], [undefined], ['0.00']])('con conductor de la empresa y tarifa %p -> 422 COMPANY_DRIVER_RATE_REQUIRED', async (rate) => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue(withDriver(rate as any));

      await expect(run(deps)).rejects.toMatchObject({ code: 'COMPANY_DRIVER_RATE_REQUIRED', httpStatus: 422 });
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
      expect(deps.fleetVehicles.updateStatus).not.toHaveBeenCalled();
    });

    it('con conductor de la empresa y tarifa digitada: completa la entrega', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue(withDriver('120.00'));
      await expect(run(deps)).resolves.toMatchObject({ status: 'ACTIVE' });
    });

    it('sin conductor de la empresa no exige tarifa', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({
        ...fakeRental,
        contract: { id: 'c', rentalId: 'rent-1', templateId: null, documentRef: 'd', status: 'SIGNED', signedAt: null, contractVariant: 'NATURAL_NO_DRIVER', correlativeNumber: 'LIMA-000001', sequenceNumber: 1, isVoided: false, createdAt: new Date() },
      } as unknown as RentalRecord);
      await expect(run(deps)).resolves.toMatchObject({ status: 'ACTIVE' });
    });
  });

  describe('decisiones de negocio 28-oct (H-21 alcolímetro obligatorio, H-24 fecha de devolución obligatoria)', () => {
    function run(deps: ReturnType<typeof buildDeps>) {
      const handler = new CompleteDeliveryHandler(
        deps.rentals,
        deps.fleetVehicles,
        deps.workContext,
        deps.matrixAuth,
        deps.transactionManager,
        deps.auditRepository,
        deps.outboxRepository,
        deps.evidenceRepository,
        deps.creationGuard,
        deps.clock,
      );
      return handler.execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 3));
    }

    it('sin resultado de alcolímetro registrado no se entrega el vehículo', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({ ...fakeRental, alcoholTestResult: null });
      await expect(run(deps)).rejects.toThrow(AlcoholTestRequiredError);
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
    });

    it('con alcolímetro desfavorable no se entrega el vehículo', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({ ...fakeRental, alcoholTestResult: 'DESFAVORABLE' });
      await expect(run(deps)).rejects.toThrow(AlcoholTestUnfavorableError);
    });

    it('18-dic #64/#8: SOAT vencido bloquea la entrega con 422 VEHICLE_DOCUMENT_EXPIRED y no cambia el vehículo', async () => {
      const deps = buildDeps();
      const documentStatus = {
        assertNoExpiredBlocking: jest
          .fn()
          .mockRejectedValue(new VehicleDocumentExpiredError('SOAT vencido el 10/12/2026: no se puede entregar el vehículo')),
      };
      const handler = new CompleteDeliveryHandler(
        deps.rentals,
        deps.fleetVehicles,
        deps.workContext,
        deps.matrixAuth,
        deps.transactionManager,
        deps.auditRepository,
        deps.outboxRepository,
        deps.evidenceRepository,
        deps.creationGuard,
        deps.clock,
        undefined,
        undefined,
        undefined,
        documentStatus as never,
      );
      await expect(
        handler.execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 3)),
      ).rejects.toMatchObject({
        code: 'VEHICLE_DOCUMENT_EXPIRED',
        detail: 'SOAT vencido el 10/12/2026: no se puede entregar el vehículo',
      });
      expect(documentStatus.assertNoExpiredBlocking).toHaveBeenCalledWith('veh-1');
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
      expect(deps.fleetVehicles.updateStatus).not.toHaveBeenCalled();
    });

    it('18-dic #64/#8: con documentos al día (o faltantes) la entrega continúa', async () => {
      const deps = buildDeps();
      const documentStatus = { assertNoExpiredBlocking: jest.fn().mockResolvedValue(undefined) };
      const handler = new CompleteDeliveryHandler(
        deps.rentals,
        deps.fleetVehicles,
        deps.workContext,
        deps.matrixAuth,
        deps.transactionManager,
        deps.auditRepository,
        deps.outboxRepository,
        deps.evidenceRepository,
        deps.creationGuard,
        deps.clock,
        undefined,
        undefined,
        undefined,
        documentStatus as never,
      );
      await expect(
        handler.execute(new CompleteDeliveryCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 4, 35, 3)),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
    });

    it('un alquiler directo sin fecha de devolución prevista no se entrega', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({ ...fakeRental, expectedEndAt: null });
      await expect(run(deps)).rejects.toThrow(ExpectedEndDateRequiredError);
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
    });

    it('TAREA 4: con garantia requerida y sin pago registrado -> rechaza con 422 GUARANTEE_PAYMENT_REQUIRED', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({
        ...fakeRental,
        contract: { id: 'c1', rentalId: 'rent-1', templateId: null, documentRef: 'doc', status: 'SIGNED', signedAt: new Date(), depositRequired: true, createdAt: new Date() },
        deposit: { id: 'd1', rentalId: 'rent-1', originalAmount: '500.00', currency: 'PEN', status: 'HELD', reservationCreditAmount: '0.00', payment: null, createdAt: new Date() },
      });
      await expect(run(deps)).rejects.toMatchObject({
        response: { code: 'GUARANTEE_PAYMENT_REQUIRED' },
        status: 422,
      });
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
    });

    it('TAREA 4: con garantia pagada y pago de alquiler pendiente -> entrega con exito (el pago de alquiler no bloquea)', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({
        ...fakeRental,
        contract: {
          ...fakeRental.contract!,
          depositRequired: true,
        },
        deposit: {
          id: 'd1',
          rentalId: 'rent-1',
          originalAmount: '500.00',
          currency: 'PEN',
          status: 'HELD',
          reservationCreditAmount: '0.00',
          payment: { amount: '500.00', method: 'EFECTIVO', operationNumber: '123', payerName: 'Juan', payerDocumentNumber: null, payerIsExternalAgent: false, externalAgentVerifiedBy: null, voucherDocumentId: null, registeredBy: 'u' },
          createdAt: new Date(),
        },
        payments: [], // Sin pago de alquiler
      });
      const res = await run(deps);
      expect(res.status).toBe('ACTIVE');
      expect(deps.rentals.completeDelivery).toHaveBeenCalled();
    });

    it('A1: contrato con número anulado (isVoided=true) -> rechaza confirmar entrega con 422 CONTRACT_NUMBER_REQUIRED', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({
        ...fakeRental,
        contract: {
          ...fakeRental.contract!,
          correlativeNumber: 'LIMA-000001',
          sequenceNumber: 1,
          isVoided: true,
          voidReason: 'Hoja dañada QA',
          voidedBy: 'uid-qa',
          voidedAt: new Date(),
        },
      });
      await expect(run(deps)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'CONTRACT_NUMBER_REQUIRED' }),
        status: 422,
      });
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
    });

    it('A1: contrato sin correlativo asignado -> rechaza confirmar entrega con 422 CONTRACT_NUMBER_REQUIRED', async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue({
        ...fakeRental,
        contract: {
          ...fakeRental.contract!,
          correlativeNumber: null,
          sequenceNumber: null,
          isVoided: false,
        },
      });
      await expect(run(deps)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'CONTRACT_NUMBER_REQUIRED', retryable: false }),
        status: 422,
      });
      expect(deps.rentals.completeDelivery).not.toHaveBeenCalled();
    });

    it.each([
      {
        label: 'persona natural con notaría',
        variant: 'NATURAL_NO_DRIVER',
        depositRequired: true,
        companyDriverDailyRate: null,
        reservationId: null,
        identityMode: 'NOTARY',
      },
      {
        label: 'persona jurídica sin notaría (RENIEC)',
        variant: 'LEGAL_NO_DRIVER',
        depositRequired: true,
        companyDriverDailyRate: null,
        reservationId: null,
        identityMode: 'RENIEC',
      },
      {
        label: 'conductor de la empresa (sin garantía)',
        variant: 'NATURAL_WITH_COMPANY_DRIVER',
        depositRequired: false,
        companyDriverDailyRate: '120.00',
        reservationId: null,
        identityMode: 'NOTARY',
      },
      {
        label: 'alquiler originado desde reserva',
        variant: 'NATURAL_NO_DRIVER',
        depositRequired: true,
        companyDriverDailyRate: null,
        reservationId: 'res-qa-r3',
        identityMode: 'RENIEC',
      },
    ])('R3: modo "$label" exige correlativo vigente y completa entrega sin quedar atrapado', async (mode) => {
      const baseModeRental = {
        ...fakeRental,
        reservationId: mode.reservationId,
        companyDriverDailyRate: mode.companyDriverDailyRate,
        notaryEvaluation: {
          id: 'not-r3',
          policyVersion: 1,
          result: mode.identityMode === 'NOTARY' ? 'REQUIRED' : 'EXEMPT',
          reason: 'Evaluación QA',
          evaluatedAt: new Date(),
          approvedBy: null,
          justification: null,
          identityMode: mode.identityMode as 'NOTARY' | 'RENIEC',
        },
        deposit: mode.depositRequired
          ? {
              id: 'dep-r3',
              rentalId: 'rent-1',
              originalAmount: '500.00',
              currency: 'PEN',
              status: 'HELD',
              reservationCreditAmount: mode.reservationId ? '500.00' : '0.00',
              payment: mode.reservationId
                ? null
                : {
                    amount: '500.00',
                    method: 'EFECTIVO',
                    operationNumber: 'OP-QA-R3',
                    payerName: 'Cliente QA',
                    payerDocumentNumber: null,
                    payerIsExternalAgent: false,
                    externalAgentVerifiedBy: null,
                    voucherDocumentId: null,
                    registeredBy: 'uid-1',
                  },
              createdAt: new Date(),
            }
          : null,
      };

      // Sin correlativo -> 422 CONTRACT_NUMBER_REQUIRED (retryable: false)
      const depsBlocked = buildDeps();
      depsBlocked.rentals.findById.mockResolvedValue({
        ...baseModeRental,
        contract: {
          ...fakeRental.contract!,
          contractVariant: mode.variant,
          depositRequired: mode.depositRequired,
          correlativeNumber: null,
          sequenceNumber: null,
          isVoided: false,
        },
      });
      await expect(run(depsBlocked)).rejects.toMatchObject({
        status: 422,
        response: expect.objectContaining({ code: 'CONTRACT_NUMBER_REQUIRED', retryable: false }),
      });

      // Con correlativo vigente -> completa entrega correctamente (ACTIVE)
      const depsAllowed = buildDeps();
      depsAllowed.rentals.findById.mockResolvedValue({
        ...baseModeRental,
        contract: {
          ...fakeRental.contract!,
          contractVariant: mode.variant,
          depositRequired: mode.depositRequired,
          correlativeNumber: 'LIMA-000010',
          sequenceNumber: 10,
          isVoided: false,
        },
      });
      const delivered = await run(depsAllowed);
      expect(delivered.status).toBe('ACTIVE');
    });
  });
});
