import { RegisteredByAuditService } from './registered-by-audit.service';
import {
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from './user-actor-name-resolver.service';
import { toRentalResponse } from '../../../rentals/presentation/http/rental.mapper';
import { toReturnResponse } from '../../../returns/presentation/http/return.mapper';
import { toReservationResponse } from '../../../reservations/presentation/http/reservation.mapper';
import { toInquirySummaryResponse } from '../../../inquiries/presentation/http/inquiry.mapper';
import { ListPaymentMovementsHandler } from '../../../payments/application/queries/list-payment-movements.handler';
import { ListPaymentMovementsQuery } from '../../../payments/application/queries/list-payment-movements.query';
import { SubsanateOperationalObservationHandler } from '../../../fleet/application/commands/subsanate-operational-observation.handler';
import { SubsanateOperationalObservationCommand } from '../../../fleet/application/commands/subsanate-operational-observation.command';

describe('Correo y nombre del responsable (11-dic-2026)', () => {
  it('registro antiguo con createdByName "Usuario xxxx" e id resuelve al correo real desde Firebase', async () => {
    const prismaMock = {
      employee: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const identityMock = {
      findUsersByUids: jest.fn().mockResolvedValue({
        KnctMfEt999988887777: { email: 'asesor@kairos.pe', name: null },
      }),
    };
    const resolver = new UserActorNameResolverService(prismaMock as never, identityMock as never);
    const service = new RegisteredByAuditService(
      { authorize: jest.fn() } as never,
      { isAllowed: jest.fn() } as never,
      resolver,
    );

    const actorsMap = await service.resolveActors(['KnctMfEt999988887777'], 'comp-1');
    const formatted = service.format({
      createdBy: 'KnctMfEt999988887777',
      createdByName: 'Usuario KnctMfEt',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      actorsMap,
    });

    expect(formatted).toEqual({
      registradoPor: {
        id: 'KnctMfEt999988887777',
        correo: 'asesor@kairos.pe',
        nombre: 'asesor@kairos.pe',
      },
      registradoEn: '2026-12-01T10:00:00.000Z',
    });
  });

  it('al vincular ficha de Personal, el registro antiguo pasa a mostrar correo + nombre del colaborador', async () => {
    const prismaMock = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            firebaseUid: 'KnctMfEt999988887777',
            fullName: 'Lucía Paredes',
            email: 'lucia@kairos.pe',
          },
        ]),
      },
    };
    const identityMock = {
      findUsersByUids: jest.fn().mockResolvedValue({
        KnctMfEt999988887777: { email: 'lucia.cuenta@kairos.pe', name: null },
      }),
    };
    const resolver = new UserActorNameResolverService(prismaMock as never, identityMock as never);
    const service = new RegisteredByAuditService(
      { authorize: jest.fn() } as never,
      { isAllowed: jest.fn() } as never,
      resolver,
    );

    const actorsMap = await service.resolveActors(['KnctMfEt999988887777'], 'comp-1');
    const formatted = service.format({
      createdBy: 'KnctMfEt999988887777',
      createdByName: 'Usuario KnctMfEt',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      actorsMap,
    });

    expect(formatted.registradoPor).toEqual({
      id: 'KnctMfEt999988887777',
      correo: 'lucia.cuenta@kairos.pe',
      nombre: 'Lucía Paredes',
    });
  });

  it('sin permiso AUDIT.VIEW_ACTORS no devuelve ni correo ni nombre ni registradoPor en alquileres, devoluciones, reservas, consultas y pagos', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    const actorsMap = new Map([
      ['uid-1', { correo: 'privado@kairos.pe', nombre: 'Nombre Privado' }],
    ]);

    const rentalResp = toRentalResponse(
      {
        id: 'rent-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'br-1',
        inquiryId: null,
        reservationId: null,
        customerId: 'cust-1',
        customerName: 'Cliente QA',
        customerDocNumber: '12345678',
        vehicleId: 'veh-1',
        vehiclePlate: 'QAA-100',
        vehicleBrand: 'Kia',
        vehicleModel: 'Rio',
        vehicleDepositMinimum: 800,
        planCode: 'NORMAL',
        status: 'ACTIVE',
        startAt: now,
        expectedEndAt: now,
        alcoholTestResult: null,
        createdAt: now,
        createdBy: 'uid-1',
        createdByName: 'Usuario uid12345',
        updatedAt: now,
        updatedBy: 'uid-1',
        version: 1,
        cancellation: null,
      } as never,
      { canViewActors: false, actorsMap },
    );
    expect(rentalResp.createdByEmail).toBeNull();
    expect(rentalResp.createdByName).toBeNull();
    expect(rentalResp.registradoPor).toBeUndefined();

    const returnResp = toReturnResponse(
      {
        id: 'ret-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'br-1',
        rentalId: 'rent-1',
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        vehiclePlate: 'QAA-100',
        customerName: 'Cliente QA',
        depositRequired: true,
        status: 'INSPECCION',
        custodyHolder: 'EMPRESA',
        customerPresent: true,
        mileageAtReturn: null,
        fuelLevelAtReturn: null,
        alcoholTestResult: null,
        alcoholTestNotes: null,
        scheduledAt: now,
        receivedAt: now,
        inspectedAt: null,
        closedAt: null,
        finalSettlementAmount: null,
        notes: null,
        createdAt: now,
        createdBy: 'uid-1',
        createdByName: 'Usuario uid12345',
        updatedAt: now,
        updatedBy: 'uid-1',
        version: 1,
      } as never,
      { canViewActors: false, actorsMap },
    );
    expect(returnResp.createdByEmail).toBeNull();
    expect(returnResp.createdByName).toBeNull();
    expect(returnResp.registradoPor).toBeUndefined();

    const reservationResp = toReservationResponse(
      {
        id: 'res-1',
        status: 'DRAFT',
        channelMode: 'PRESENCIAL',
        version: 1,
        customerId: 'cust-1',
        customerName: 'Cliente QA',
        vehicleId: 'veh-1',
        vehiclePlate: 'QAA-100',
        vehicleLabel: 'Kia Rio',
        startAt: now,
        endAt: now,
        requiredPaymentAmount: '300.00',
        currency: 'PEN',
        paymentValidatedAt: null,
        documentsCompletedAt: null,
        payment: null,
        confirmedAt: null,
        createdAt: now,
        createdBy: 'uid-1',
        createdByName: 'Usuario uid12345',
        holdExpiresAt: null,
        holdChannel: null,
      } as never,
      { canViewActors: false, actorsMap },
    );
    expect(reservationResp.createdByEmail).toBeNull();
    expect(reservationResp.createdByName).toBeNull();
    expect(reservationResp.registradoPor).toBeUndefined();

    const inquiryResp = toInquirySummaryResponse(
      {
        id: 'inq-1',
        operatingCompanyId: 'comp-1',
        branchId: 'br-1',
        status: 'ABIERTA',
        channel: 'PRESENCIAL',
        touristUse: false,
        customerId: 'cust-1',
        destination: 'Cusco',
        estimatedDays: 2,
        travelStartDate: null,
        partySize: 2,
        dataOrigin: 'MANUAL',
        closedReason: null,
        version: 1,
        createdAt: now,
        createdBy: 'uid-1',
        createdByName: 'Usuario uid12345',
      } as never,
      { canViewActors: false, actorsMap },
    );
    expect(inquiryResp.createdByEmail).toBeNull();
    expect(inquiryResp.createdByName).toBeNull();
    expect(inquiryResp.registradoPor).toBeUndefined();

    const listMovements = new ListPaymentMovementsHandler(
      {
        authorize: jest.fn().mockResolvedValue({
          context: { organizationId: 'org-1', roleId: 'OP', companyId: 'comp-1', branchId: 'br-1' },
          scope: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'br-1' },
        }),
      } as never,
      {
        list: jest.fn().mockResolvedValue({
          total: 1,
          data: [
            {
              id: 'mov-1',
              registeredBy: 'uid-1',
              registeredAt: now,
            },
          ],
        }),
      } as never,
      { isAllowed: jest.fn().mockResolvedValue(false) } as never,
      { resolveActors: jest.fn().mockResolvedValue(actorsMap) } as never,
    );
    const movementsResp = await listMovements.execute(
      new ListPaymentMovementsQuery('actor-op', 'comp-1', 'br-1', undefined, 20, 0),
    );
    expect(movementsResp.data[0].registradoPor).toBeUndefined();
  });

  it('SubsanateOperationalObservationHandler ignora actorName del navegador y resuelve desde firebaseUid', async () => {
    const prismaMock = {
      vehicleOperationalRecord: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rec-1',
          vehicleId: 'veh-1',
          formatType: 'FORMATO_05_RIO',
          observationStatus: 'PENDIENTE',
        }),
        update: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'rec-1',
          vehicleId: 'veh-1',
          formatType: 'FORMATO_05_RIO',
          ...data,
        })),
      },
    };
    const resolverMock = {
      resolveActor: jest.fn().mockResolvedValue({
        correo: 'real@kairos.pe',
        nombre: 'Mecánico Real',
      }),
    };
    const handler = new SubsanateOperationalObservationHandler(
      {
        authorize: jest.fn().mockResolvedValue({
          scope: { organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'br-1' },
        }),
      } as never,
      prismaMock as never,
      { now: () => new Date('2026-12-11T12:00:00.000Z') } as never,
      { recordFleetEvent: jest.fn().mockResolvedValue(undefined) } as never,
      resolverMock as never,
    );

    const result = await handler.execute(
      new SubsanateOperationalObservationCommand(
        'uid-real',
        'comp-1',
        'br-1',
        'rec-1',
        'Se cambió el foco',
        'Nombre Falsificado Por Navegador',
      ),
    );

    expect(resolverMock.resolveActor).toHaveBeenCalledWith('uid-real', 'comp-1');
    expect(result.subsanatedByEmail).toBe('real@kairos.pe');
    expect(result.subsanatedByName).toBe('Mecánico Real');
    expect(result.subsanatedByName).not.toBe('Nombre Falsificado Por Navegador');
    expect(prismaMock.vehicleOperationalRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subsanatedBy: 'uid-real',
          subsanatedByName: 'Mecánico Real',
        }),
      }),
    );
  });

  it('RegisteredByAuditService.format nunca devuelve fragmentos de uid si el mapa está vacío', () => {
    const service = new RegisteredByAuditService(
      { authorize: jest.fn() } as never,
      { isAllowed: jest.fn() } as never,
      {} as never,
    );
    const formatted = service.format({
      createdBy: 'KnctMfEt999988887777',
      createdByName: 'Usuario KnctMfEt',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
    });

    expect(formatted.registradoPor).toEqual({
      id: 'KnctMfEt999988887777',
      correo: null,
      nombre: UNKNOWN_ACTOR_LABEL,
    });
  });
});
