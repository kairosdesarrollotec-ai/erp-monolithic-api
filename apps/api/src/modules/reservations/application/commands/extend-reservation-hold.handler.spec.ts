import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExtendReservationHoldHandler } from './extend-reservation-hold.handler';
import { ExtendReservationHoldCommand } from './extend-reservation-hold.command';
import { HoldExtensionLimitExceededError, ReservationStateConflictError } from '../../domain/reservation-errors';
import type { ReservationRecord, ReservationRepositoryPort } from '../ports/reservation-repository.port';
import type { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import type { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import type { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import type { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';

const NOW = new Date('2026-12-02T15:10:00.000Z');
const PREV_EXP = new Date('2026-12-02T15:30:00.000Z');
const NEW_EXP = new Date('2026-12-02T16:00:00.000Z');

function draftRecord(overrides: Partial<ReservationRecord> = {}): ReservationRecord {
  return {
    id: 'res-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    inquiryId: 'inq-1',
    customerId: 'cust-1',
    customerName: 'Cliente Prueba',
    vehicleId: 'veh-1',
    vehiclePlate: 'ABC-123',
    vehicleLabel: 'Kia Rio - ABC-123',
    status: 'DRAFT',
    channelMode: 'PRESENCIAL',
    startAt: new Date('2026-12-10T14:00:00.000Z'),
    endAt: new Date('2026-12-12T14:00:00.000Z'),
    requiredPaymentAmount: '300.00',
    currency: 'PEN',
    paymentPolicyVersion: 1,
    paymentValidatedAt: null,
    documentsCompletedAt: null,
    confirmedAt: null,
    createdAt: new Date('2026-12-02T15:00:00.000Z'),
    createdBy: 'uid-front',
    holdExpiresAt: PREV_EXP,
    holdChannel: 'PRESENCIAL',
    version: 1,
    ...overrides,
  };
}

function build(overrides: { existing?: ReservationRecord | null; extendImpl?: jest.Mock; allowed?: boolean } = {}) {
  const tx = {} as any;
  const existing = overrides.existing === undefined ? draftRecord() : overrides.existing;
  const reservations = {
    findById: jest.fn().mockResolvedValue(existing),
    extendHold:
      overrides.extendImpl ??
      jest.fn().mockResolvedValue({
        reservation: draftRecord({ holdExpiresAt: NEW_EXP }),
        previousExpiresAt: PREV_EXP,
        newExpiresAt: NEW_EXP,
        appliedMinutes: 30,
        extendedCount: 1,
        holdChannel: 'PRESENCIAL',
      }),
  } as unknown as jest.Mocked<ReservationRepositoryPort>;
  const workContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: 'org-1',
      companyId: 'comp-1',
      branchId: 'branch-1',
      roleId: 'role-FRONT_OFFICE',
    }),
  } as unknown as WorkContextAuthorizationService;
  const matrixAuth = {
    assertAllowed:
      overrides.allowed === false
        ? jest.fn().mockRejectedValue(new ForbiddenException({ code: 'ROLE_NOT_ALLOWED' }))
        : jest.fn().mockResolvedValue(undefined),
  } as unknown as MatrixAuthorizationService;
  const transactionManager = {
    run: jest.fn().mockImplementation((fn: (t: any) => Promise<any>) => fn(tx)),
  } as unknown as TransactionManagerPort;
  const audit = {
    recordReservationEvent: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AuditEventRepositoryPort>;
  const clock = { now: () => NOW };
  const handler = new ExtendReservationHoldHandler(reservations, workContext, matrixAuth, transactionManager, audit, clock);
  return { handler, reservations, matrixAuth, transactionManager, audit, tx };
}

describe('ExtendReservationHoldHandler (T5)', () => {
  it('permiso de Front Office (RESERVATION.CREATE), amplía el bloqueo presencial y audita RESERVATION_HOLD_EXTENDED con motivo', async () => {
    const { handler, reservations, matrixAuth, audit, tx } = build();

    const result = await handler.execute(
      new ExtendReservationHoldCommand('res-1', 'uid-front', 'comp-1', 'branch-1', 'Cliente en ventanilla firmando comprobante', 30),
    );

    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith('org-1', 'role-FRONT_OFFICE', 'RESERVATION', 'CREATE', {
      companyId: 'comp-1',
      branchId: 'branch-1',
    });
    expect(reservations.extendHold).toHaveBeenCalledWith(
      {
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'branch-1',
        id: 'res-1',
        additionalMinutes: 30,
        now: NOW,
      },
      tx,
    );
    expect(audit.recordReservationEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        actorUserId: 'uid-front',
        reservationId: 'res-1',
        action: 'RESERVATION_HOLD_EXTENDED',
        changes: expect.objectContaining({
          reason: 'Cliente en ventanilla firmando comprobante',
          holdChannel: 'PRESENCIAL',
          appliedMinutes: 30,
          extendedCount: 1,
          previousExpiresAt: PREV_EXP.toISOString(),
          newExpiresAt: NEW_EXP.toISOString(),
        }),
      }),
      tx,
    );
    expect(result.holdExpiresAt).toEqual(NEW_EXP);
  });

  it('exige motivo de al menos 5 caracteres (400 REASON_REQUIRED)', async () => {
    const { handler, reservations } = build();
    await expect(
      handler.execute(new ExtendReservationHoldCommand('res-1', 'uid-front', 'comp-1', 'branch-1', '   ')),
    ).rejects.toThrow(BadRequestException);
    expect(reservations.extendHold).not.toHaveBeenCalled();
  });

  it('rechaza con 403 si el rol no tiene permiso RESERVATION.CREATE', async () => {
    const { handler } = build({ allowed: false });
    await expect(
      handler.execute(new ExtendReservationHoldCommand('res-1', 'uid-aud', 'comp-1', 'branch-1', 'Motivo valido')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rechaza con 404 si la reserva no existe en el scope y 409 si no esta en DRAFT', async () => {
    const missing = build({ existing: null });
    await expect(
      missing.handler.execute(new ExtendReservationHoldCommand('res-1', 'uid-front', 'comp-1', 'branch-1', 'Motivo valido')),
    ).rejects.toThrow(NotFoundException);

    const confirmed = build({ existing: draftRecord({ status: 'CONFIRMED' }) });
    await expect(
      confirmed.handler.execute(new ExtendReservationHoldCommand('res-1', 'uid-front', 'comp-1', 'branch-1', 'Motivo valido')),
    ).rejects.toThrow(ReservationStateConflictError);
  });

  it('propaga 422 HOLD_EXTENSION_LIMIT_EXCEEDED cuando supera el tope de 60 min o es remoto sin escribir auditoría', async () => {
    const { handler, audit } = build({
      extendImpl: jest.fn().mockRejectedValue(new HoldExtensionLimitExceededError('Tope superado')),
    });
    await expect(
      handler.execute(new ExtendReservationHoldCommand('res-1', 'uid-front', 'comp-1', 'branch-1', 'Motivo valido', 30)),
    ).rejects.toThrow(HoldExtensionLimitExceededError);
    expect(audit.recordReservationEvent).not.toHaveBeenCalled();
  });
});
