import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CancelReservationHandler } from './cancel-reservation.handler';
import { CancelReservationCommand } from './cancel-reservation.command';
import { ReservationRepositoryPort, ReservationRecord, ReservationScope } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { assertReservationRoleAllowed } from '../policies/reservation-role-policy';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ReservationStateConflictError } from '../../domain/reservation-errors';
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
    status: 'CONFIRMED',
    channelMode: 'PRESENCIAL',
    startAt: new Date('2026-09-20T14:00:00Z'),
    endAt: new Date('2026-09-22T14:00:00Z'),
    requiredPaymentAmount: '300.00',
    currency: 'PEN',
    paymentPolicyVersion: 1,
    paymentValidatedAt: new Date(),
    documentsCompletedAt: new Date(),
    confirmedAt: new Date(),
    createdAt: new Date(),
    createdBy: 'uid-1',
    version: 2,
    ...overrides,
  };
}

const SCOPE: ReservationScope = { organizationId: 'org-1', operatingCompanyId: 'company-1', branchId: 'branch-1' };
const FAKE_TX = { __fakeTx: true } as any;

function buildDeps(existing: ReservationRecord | null, role = 'FRONT_OFFICE') {
  const reservations: jest.Mocked<ReservationRepositoryPort> = {
    findCustomerById: jest.fn(),
    findVehicleById: jest.fn(),
    isVehicleAvailable: jest.fn(),
    create: jest.fn(),
    findById: jest.fn().mockResolvedValue(existing),
    list: jest.fn(),
    registerPayment: jest.fn(),
    registerDocuments: jest.fn(),
    confirm: jest.fn(),
    cancel: jest.fn().mockResolvedValue(existing ? { ...existing, status: 'CANCELLED', version: existing.version + 1 } : undefined),
    cancelOriginInquiry: jest.fn().mockResolvedValue(true),
  };
  const workContext = {
    authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'company-1', branchId: 'branch-1', ...testRole(role) }),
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

describe('CancelReservationHandler', () => {
  it('CR-06: sin motivo escrito -> RESERVATION_CANCEL_NOTE_REQUIRED y no consulta nada', async () => {
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(buildRecord());
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);
    await expect(
      handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', '  ')),
    ).rejects.toMatchObject({ code: 'RESERVATION_CANCEL_NOTE_REQUIRED' });
  });

  it('cancela por cambio solicitado por el cliente y audita la razon (BR-RES-003)', async () => {
    const existing = buildRecord();
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    const result = await handler.execute(
      new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', 'Cambio de fecha'),
    );

    expect(reservations.cancel).toHaveBeenCalledWith(
      {
        id: 'res-1',
        organizationId: 'org-1',
        operatingCompanyId: 'company-1',
        branchId: 'branch-1',
        expectedVersion: 2,
        reason: 'CUSTOMER_REQUESTED_CHANGE',
        note: 'Cambio de fecha',
      },
      FAKE_TX,
    );
    expect(audit.recordReservationEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RESERVATION_CANCELLED_FOR_CHANGE', actorUserId: 'uid-1' }),
      FAKE_TX,
    );
    expect(outbox.publish).toHaveBeenCalledWith(
      expect.objectContaining({ aggregateType: 'Reservation', aggregateId: 'res-1', eventType: 'ReservationCancelled' }),
      FAKE_TX,
    );
    expect(reservations.cancelOriginInquiry).toHaveBeenCalledWith(
      'inq-1',
      'Reserva cancelada: CUSTOMER_REQUESTED_CHANGE - Cambio de fecha',
      SCOPE,
      FAKE_TX,
    );
    expect(result.status).toBe('CANCELLED');
  });

  it('O-39: si la reserva no tiene inquiryId, no llama a cancelOriginInquiry', async () => {
    const existing = buildRecord({ inquiryId: null });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await handler.execute(
      new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', 'Cambio de fecha'),
    );

    expect(reservations.cancelOriginInquiry).not.toHaveBeenCalled();
  });

  it('busca la reserva por el scope completo antes de cancelar', async () => {
    const existing = buildRecord();
    // NO_SHOW solo lo puede ejecutar Gerencia (ver reservation-role-policy.ts) - GERENCIA aqui.
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'GERENCIA');
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', 'Motivo de prueba'));

    expect(reservations.findById).toHaveBeenCalledWith('res-1', SCOPE);
  });

  /**
   * Hallazgo alto "maquina de estados incompleta": CANCELLED y CONVERTED
   * son terminales - no se puede volver a cancelar una reserva ya
   * cancelada o convertida a alquiler.
   */
  it.each(['CANCELLED', 'CONVERTED'] as const)('rechaza cancelar una reserva ya %s (estado terminal)', async (status) => {
    const existing = buildRecord({ status });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'GERENCIA');
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', 'Motivo de prueba')),
    ).rejects.toBeInstanceOf(ReservationStateConflictError);
    expect(reservations.cancel).not.toHaveBeenCalled();
  });

  it('rechaza cancelar una reserva en PENDING_SALE_RESOLUTION: solo resolve-sale la resuelve (UC-RES-004)', async () => {
    const existing = buildRecord({ status: 'PENDING_SALE_RESOLUTION' });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing);
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', 'Motivo de prueba')),
    ).rejects.toBeInstanceOf(ReservationStateConflictError);
    expect(reservations.cancel).not.toHaveBeenCalled();
  });

  it('no-show (RES-08, EX-RES-004): Gerencia cancela con NO_SHOW usando CANCEL_NO_SHOW y se audita con la razon', async () => {
    const existing = buildRecord({ startAt: new Date('2026-09-20T14:00:00Z') });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'GERENCIA');
    const clock = { now: () => new Date('2026-09-21T06:00:00Z') };
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth, clock);

    const result = await handler.execute(
      new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', 'No se presento'),
    );

    expect(result.status).toBe('CANCELLED');
    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith('org-1', 'role-GERENCIA', 'RESERVATION', 'CANCEL_NO_SHOW', expect.anything());
    expect(audit.recordReservationEvent).toHaveBeenCalledWith(
      expect.objectContaining({ changes: { reason: 'NO_SHOW', note: 'No se presento' } }),
      FAKE_TX,
    );
  });

  it('no-show (B1): permite cancelar con NO_SHOW cuando note es undefined y asigna "Cliente no se presentó" por defecto', async () => {
    const existing = buildRecord({ startAt: new Date('2026-09-20T14:00:00Z') });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'GERENCIA');
    const clock = { now: () => new Date('2026-09-21T06:00:00Z') };
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth, clock);

    const result = await handler.execute(
      new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', undefined as any),
    );

    expect(result.status).toBe('CANCELLED');
    expect(audit.recordReservationEvent).toHaveBeenCalledWith(
      expect.objectContaining({ changes: { reason: 'NO_SHOW', note: 'Cliente no se presentó' } }),
      FAKE_TX,
    );
  });

  it('no-show (C6, RES-08): rechaza con 422 RESERVATION_NO_SHOW_TOO_EARLY si el dia pactado en hora de Lima aun no ha terminado', async () => {
    // 2026-10-26T14:00:00Z = 09:00 en Lima (2026-10-26); termina a las 2026-10-27T04:59:59.999Z
    const existing = buildRecord({ startAt: new Date('2026-10-26T14:00:00Z') });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'GERENCIA');
    // Reloj a las 18:00 Lima (23:00Z del mismo dia) -> dia aun no termina
    const clock = { now: () => new Date('2026-10-26T23:00:00Z') };
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth, clock);

    await expect(
      handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', 'No se presento')),
    ).rejects.toThrow(expect.objectContaining({
      response: expect.objectContaining({
        code: 'RESERVATION_NO_SHOW_TOO_EARLY',
      }),
    }));
  });

  it('no-show (C6, RES-08): permite marcar no-show una vez terminado el dia pactado en hora de Lima', async () => {
    const existing = buildRecord({ startAt: new Date('2026-10-26T14:00:00Z') });
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'GERENCIA');
    // Reloj a las 00:00:01 Lima del dia siguiente (2026-10-27T05:00:01Z) -> dia ya termino
    const clock = { now: () => new Date('2026-10-27T05:00:01Z') };
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth, clock);

    const result = await handler.execute(
      new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', 'No se presento'),
    );

    expect(result.status).toBe('CANCELLED');
  });

  it('rechaza si la reserva no existe', async () => {
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(null, 'GERENCIA');
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new CancelReservationCommand('res-x', 'uid-1', 'company-1', 'branch-1', 1, 'NO_SHOW', 'Motivo de prueba')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  // Hallazgo ALTO PR#6 ("falta autorizacion granular por rol/accion") -
  // MATRIZ-TRAZABILIDAD-COMPLETA.md fila RES-08: cancelacion por no-show
  // es la unica accion de Reserva restringida a un solo rol (Gerencia).
  it('rechaza cancelar por no-show si el rol autorizado no es Gerencia', async () => {
    const existing = buildRecord();
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'FRONT_OFFICE');
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'NO_SHOW', 'Motivo de prueba')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(reservations.cancel).not.toHaveBeenCalled();
  });

  it('permite cancelar por cambio solicitado por el cliente con rol Front-office (no requiere Gerencia)', async () => {
    const existing = buildRecord();
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'FRONT_OFFICE');
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    const result = await handler.execute(
      new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', 'Motivo de prueba'),
    );

    expect(result.status).toBe('CANCELLED');
  });

  it('rechaza cancelar si la matriz personalizada versionada revoca CANCEL_CUSTOMER_REQUESTED_CHANGE', async () => {
    const existing = buildRecord();
    const { reservations, workContext, audit, outbox, transactionManager } = buildDeps(existing, 'FRONT_OFFICE');
    const matrixAuth = {
      assertAllowed: jest.fn().mockRejectedValue(
        new ForbiddenException({
          code: 'ROLE_NOT_ALLOWED',
          detail: 'El rol FRONT_OFFICE no tiene permiso para realizar la accion CANCEL_CUSTOMER_REQUESTED_CHANGE sobre una Reserva segun la matriz vigente (version 2).',
        }),
      ),
      isAllowed: jest.fn().mockResolvedValue(false),
    } as unknown as MatrixAuthorizationService;

    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(
        new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', 'Motivo de prueba'),
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'ROLE_NOT_ALLOWED',
      },
    });
    expect(reservations.cancel).not.toHaveBeenCalled();
  });

  it('rechaza cualquier cancelacion si el rol autorizado no esta en la matriz de Reserva', async () => {
    const existing = buildRecord();
    const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(existing, 'AUDITORIA');
    const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

    await expect(
      handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, 'CUSTOMER_REQUESTED_CHANGE', 'Motivo de prueba')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(reservations.cancel).not.toHaveBeenCalled();
  });

  describe('DEC-RES-CANCEL-001: enum cerrado de razones', () => {
    it.each(['VEHICLE_SOLD_REFUND', 'OTHER', '', 'no_show'])(
      'rechaza el motivo %p con 400 INVALID_CANCEL_REASON sin tocar la reserva',
      async (reason) => {
        const { reservations, workContext, audit, outbox, transactionManager, matrixAuth } = buildDeps(buildRecord());
        const handler = new CancelReservationHandler(reservations, workContext, audit, outbox, transactionManager, matrixAuth);

        await expect(
          handler.execute(new CancelReservationCommand('res-1', 'uid-1', 'company-1', 'branch-1', 2, reason as any, 'Motivo de prueba')),
        ).rejects.toMatchObject({ code: 'INVALID_CANCEL_REASON', httpStatus: 400 });
        expect(reservations.cancel).not.toHaveBeenCalled();
      },
    );
  });
});
