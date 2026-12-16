import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfirmReservationHandler } from './confirm-reservation.handler';
import { ConfirmReservationCommand } from './confirm-reservation.command';
import { ReservationRepositoryPort, ReservationRecord, ReservationScope } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { assertReservationRoleAllowed } from '../policies/reservation-role-policy';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { RequirementsIncompleteError, ReservationStateConflictError, VehicleNotAvailableError } from '../../domain/reservation-errors';
import { roleKeyOfTestRoleId, testRole } from '../../../users/testing/role-fixtures';

function buildRecord(overrides: Partial<ReservationRecord> = {}): ReservationRecord {
  return {
    id: 'res-1',
    organizationId: 'org-1',
    operatingCompanyId: 'company-1',
    branchId: 'branch-1',
    inquiryId: 'inq-1',
    customerId: 'cust-1',
    customerName: 'Maria Quispe',
    vehicleId: 'veh-1',
    vehiclePlate: 'D0Y-704',
    vehicleLabel: 'Toyota Hilux - D0Y-704',
    status: 'DRAFT',
    channelMode: 'PRESENCIAL',
    startAt: new Date('2026-09-20T14:00:00Z'),
    endAt: new Date('2026-09-22T14:00:00Z'),
    requiredPaymentAmount: '300.00',
    currency: 'PEN',
    paymentPolicyVersion: 1,
    paymentValidatedAt: null,
    documentsCompletedAt: null,
    reservationContractUploaded: true,
    reservationPoliciesSigned: true,
    confirmedAt: null,
    createdAt: new Date(),
    createdBy: 'uid-1',
    version: 1,
    ...overrides,
  };
}

const SCOPE: ReservationScope = { organizationId: 'org-1', operatingCompanyId: 'company-1', branchId: 'branch-1' };
const FAKE_TX = { __fakeTx: true } as any;

function buildDeps(existing: ReservationRecord | null, forbidden = false, role = 'FRONT_OFFICE') {
  const reservations: jest.Mocked<ReservationRepositoryPort> = {
    findCustomerById: jest.fn(),
    findVehicleById: jest.fn(),
    isVehicleAvailable: jest.fn(),
    create: jest.fn(),
    findById: jest.fn().mockResolvedValue(existing),
    list: jest.fn(),
    registerPayment: jest.fn(),
    registerDocuments: jest.fn(),
    confirm: jest.fn().mockResolvedValue(existing ? { ...existing, status: 'CONFIRMED', version: existing.version + 1 } : undefined),
    cancel: jest.fn(),
  };
  const workContext = {
    authorize: forbidden
      ? jest.fn().mockRejectedValue(new ForbiddenException())
      : jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'company-1', branchId: 'branch-1', ...testRole(role) }),
  } as unknown as jest.Mocked<WorkContextAuthorizationService>;
  const audit: jest.Mocked<AuditEventRepositoryPort> = {
    recordLoginAttempt: jest.fn(),
    recordWorkContextSelection: jest.fn(),
    recordReservationEvent: jest.fn(),
    recordInquiryEvent: jest.fn(),
    recordAdminEvent: jest.fn(),
    recordRentalEvent: jest.fn(),
    recordIncidentEvent: jest.fn(),
    recordRecruitmentEvent: jest.fn(),
    recordHrAdministrationEvent: jest.fn(),
  };
  const outbox: jest.Mocked<OutboxEventRepositoryPort> = {
    publish: jest.fn(),
  };
  const transactionManager: jest.Mocked<TransactionManagerPort> = {
    run: jest.fn((work: any) => work(FAKE_TX)),
  };
  const matrixAuth = {
    assertAllowed: jest.fn().mockImplementation(async (_orgId, r, _mod, action) => {
      assertReservationRoleAllowed(roleKeyOfTestRoleId(r), action);
    }),
    isAllowed: jest.fn().mockResolvedValue(true),
  } as unknown as MatrixAuthorizationService;
  return { reservations, workContext, audit, outbox, transactionManager, matrixAuth };
}

describe('ConfirmReservationHandler', () => {
  it('confirma cuando pago y documentos estan ambos completos', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    const result = await handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1));

    expect(reservations.confirm).toHaveBeenCalledWith('res-1', SCOPE, 1, FAKE_TX);
    expect(audit.recordReservationEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RESERVATION_CONFIRMED', actorUserId: 'uid-1', organizationId: 'org-1' }),
      FAKE_TX,
    );
    expect(outbox.publish).toHaveBeenCalledWith(
      expect.objectContaining({ aggregateType: 'Reservation', aggregateId: 'res-1', eventType: 'ReservationConfirmed' }),
      FAKE_TX,
    );
    expect(result.status).toBe('CONFIRMED');
  });

  /**
   * Hallazgo critico "cambio de estado y auditoria no son atomicos":
   * confirmar y auditar corren dentro de la misma transaccion abierta
   * por TransactionManagerPort.run, con aislamiento Serializable
   * (seccion 10.1 del TDD).
   */
  it('cliente ROJO: no se confirma la reserva (29-oct #3); AMBAR si se permite', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const red = buildDeps(existing);
    (red.reservations.findCustomerById as jest.Mock).mockResolvedValue({ id: 'c', organizationId: 'org-1', operatingCompanyId: 'company-1', status: 'ROJO' });
    const handlerRed = new ConfirmReservationHandler(red.reservations, red.workContext, red.audit, red.outbox, red.transactionManager, red.matrixAuth);
    await expect(handlerRed.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1))).rejects.toThrow(/ROJO/);
    expect(red.reservations.confirm).not.toHaveBeenCalled();

    const amber = buildDeps(existing);
    (amber.reservations.findCustomerById as jest.Mock).mockResolvedValue({ id: 'c', organizationId: 'org-1', operatingCompanyId: 'company-1', status: 'AMBAR' });
    const handlerAmber = new ConfirmReservationHandler(amber.reservations, amber.workContext, amber.audit, amber.outbox, amber.transactionManager, amber.matrixAuth);
    const result = await handlerAmber.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1));
    expect(result.status).toBe('CONFIRMED');
  });

  it('rechaza con RESERVATION_EXCEEDS_GUARANTEE si el monto supera la garantía del vehículo', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    reservations.findVehicleById.mockResolvedValue({ id: 'veh-1', operatingCompanyId: 'company-1', depositMinimum: 250 });
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toMatchObject({ code: 'RESERVATION_EXCEEDS_GUARANTEE', httpStatus: 422 });
    expect(reservations.confirm).not.toHaveBeenCalled();
  });

  it('B3: si el vehiculo ya fue tomado al momento de confirmar -> rechaza con VEHICLE_NOT_AVAILABLE (409)', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    reservations.confirm.mockRejectedValue(new VehicleNotAvailableError({ from: existing.startAt, to: existing.endAt }));
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toMatchObject({
      code: 'VEHICLE_NOT_AVAILABLE',
      httpStatus: 409,
    });
  });

  it('abre la transaccion con aislamiento Serializable', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1));

    expect(transactionManager.run).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
  });

  it('rechaza con REQUIREMENTS_INCOMPLETE si falta el pago', async () => {
    const existing = buildRecord({ paymentValidatedAt: null, documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toBeInstanceOf(RequirementsIncompleteError);
    expect(reservations.confirm).not.toHaveBeenCalled();
  });

  it('rechaza con REQUIREMENTS_INCOMPLETE si faltan los documentos', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: null });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toBeInstanceOf(RequirementsIncompleteError);
  });

  it('rechaza si la reserva ya no esta en DRAFT (maquina de estados)', async () => {
    const existing = buildRecord({ status: 'CANCELLED', paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toBeInstanceOf(ReservationStateConflictError);
    expect(reservations.confirm).not.toHaveBeenCalled();
  });

  it('rechaza si la reserva no existe', async () => {
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(null);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-x', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza si la combinacion empresa/sede no es valida', async () => {
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(buildRecord(), true);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-ajena', 'branch-ajena', 1)),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // Hallazgo ALTO PR#6 ("falta autorizacion granular por rol/accion").
  it('rechaza confirmar si el rol autorizado no esta en la matriz de Reserva', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, false, 'FINANZAS');
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(reservations.confirm).not.toHaveBeenCalled();
  });

  it('rechaza confirmar si la matriz personalizada versionada revoca CONFIRM', async () => {
    const existing = buildRecord({ paymentValidatedAt: new Date(), documentsCompletedAt: new Date() });
    const { reservations, workContext, audit, outbox, transactionManager } = buildDeps(existing, false, 'FRONT_OFFICE');
    const matrixAuth = {
      assertAllowed: jest.fn().mockRejectedValue(
        new ForbiddenException({
          code: 'ROLE_NOT_ALLOWED',
          detail: 'El rol FRONT_OFFICE no tiene permiso para realizar la accion CONFIRM sobre una Reserva segun la matriz vigente (version 2).',
        }),
      ),
      isAllowed: jest.fn().mockResolvedValue(false),
    } as unknown as MatrixAuthorizationService;

    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toMatchObject({
      response: {
        code: 'ROLE_NOT_ALLOWED',
      },
    });
    expect(reservations.confirm).not.toHaveBeenCalled();
  });

  it('rechaza con REQUIREMENTS_INCOMPLETE si faltan el contrato de reserva firmado o las politicas firmadas', async () => {
    const existing = buildRecord({
      paymentValidatedAt: new Date(),
      documentsCompletedAt: new Date(),
      reservationContractUploaded: false,
      reservationPoliciesSigned: false,
    });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
    ).rejects.toMatchObject({
      code: 'REQUIREMENTS_INCOMPLETE',
      httpStatus: 422,
      extra: { missingRequirements: expect.arrayContaining(['contrato de reserva firmado', 'políticas de reserva leídas y firmadas']) },
    });
    expect(reservations.confirm).not.toHaveBeenCalled();
  });

  describe('HU-04 / BDD-RES-001 / SC-RES-007 (Reserva Remota)', () => {
    it('rechaza con RESERVATION_REQUIREMENTS_NOT_MET si es remota y falta la captura de video visto y aceptacion firmada', async () => {
      const existing = buildRecord({
        channelMode: 'VIRTUAL',
        paymentValidatedAt: new Date(),
        documentsCompletedAt: new Date(),
        videoSentConfirmationUploaded: false,
        signedAcceptanceUploaded: false,
      });
      const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
      const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

      await expect(
        handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
      ).rejects.toMatchObject({
        code: 'RESERVATION_REQUIREMENTS_NOT_MET',
        httpStatus: 422,
        missingRequirements: expect.arrayContaining(['captura de confirmación de que el cliente vio el video del vehículo', 'documento de aceptación firmado']),
      });
      expect(reservations.confirm).not.toHaveBeenCalled();
    });

    it('rechaza si es remota por ubicacion FUERA_DE_AYACUCHO y falta aceptacion firmada', async () => {
      const existing = buildRecord({
        customerLocation: 'FUERA_DE_AYACUCHO',
        paymentValidatedAt: new Date(),
        documentsCompletedAt: new Date(),
        videoSentConfirmationUploaded: true,
        signedAcceptanceUploaded: false,
      });
      const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
      const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

      await expect(
        handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1)),
      ).rejects.toMatchObject({
        code: 'RESERVATION_REQUIREMENTS_NOT_MET',
        missingRequirements: ['documento de aceptación firmado'],
      });
    });

    it('confirma reserva remota cuando tiene la captura de video visto y aceptacion firmada', async () => {
      const existing = buildRecord({
        channelMode: 'VIRTUAL',
        customerLocation: 'FUERA_DE_AYACUCHO',
        paymentValidatedAt: new Date(),
        documentsCompletedAt: new Date(),
        videoSentConfirmationUploaded: true,
        signedAcceptanceUploaded: true,
      });
      const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
      const handler = new ConfirmReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

      const result = await handler.execute(new ConfirmReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 1));
      expect(reservations.confirm).toHaveBeenCalledWith('res-1', SCOPE, 1, FAKE_TX);
      expect(result.status).toBe('CONFIRMED');
    });
  });
});
