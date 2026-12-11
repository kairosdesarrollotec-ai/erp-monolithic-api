import { ForbiddenException } from '@nestjs/common';
import { GetEntityTimelineHandler } from './get-entity-timeline.handler';

describe('GetEntityTimelineHandler', () => {
  let handler: GetEntityTimelineHandler;
  let prismaMock: any;
  let matrixAuthMock: any;
  let nameResolverMock: any;

  beforeEach(() => {
    prismaMock = {
      auditEvent: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn(),
      },
      inquiry: {
        findFirst: jest.fn(),
      },
      reservation: {
        findFirst: jest.fn(),
      },
      rental: {
        findFirst: jest.fn(),
      },
      rentalReturn: {
        findFirst: jest.fn(),
      },
    };
    matrixAuthMock = {
      assertAllowed: jest.fn(),
    };
    nameResolverMock = {
      resolveNames: jest.fn(),
    };

    handler = new GetEntityTimelineHandler(prismaMock, matrixAuthMock, nameResolverMock);
  });

  it('rechaza con 403 ForbiddenException si el rol no tiene AUDIT.VIEW_ACTORS', async () => {
    matrixAuthMock.assertAllowed.mockRejectedValueOnce(
      new ForbiddenException('Permiso denegado: se requiere AUDIT.VIEW_ACTORS'),
    );

    await expect(
      handler.execute({
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        firebaseUid: 'user-op',
        roleId: 'OPERADOR',
        entityType: 'rental',
        entityId: 'rent-123',
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(matrixAuthMock.assertAllowed).toHaveBeenCalledWith(
      'org-1',
      'OPERADOR',
      'AUDIT',
      'VIEW_ACTORS',
      { companyId: 'comp-1', branchId: 'branch-1' },
    );
  });

  it('devuelve la línea de tiempo con acciones legibles en español, nombres resueltos y duración calculada', async () => {
    matrixAuthMock.assertAllowed.mockResolvedValueOnce(undefined);

    const now = new Date('2026-11-30T10:00:00.000Z');
    const deliveryTime = new Date('2026-11-30T10:45:00.000Z');

    prismaMock.rental.findFirst.mockResolvedValueOnce({
      createdAt: now,
      status: 'ACTIVE',
      updatedAt: deliveryTime,
    });

    prismaMock.auditEvent.findFirst.mockResolvedValueOnce({
      createdAt: deliveryTime,
    });

    prismaMock.auditEvent.count.mockResolvedValueOnce(3);

    prismaMock.auditEvent.findMany.mockResolvedValueOnce([
      {
        id: 'evt-1',
        action: 'RENTAL_CREATED',
        actorUserId: 'user-asesor',
        createdAt: now,
        changes: null,
      },
      {
        id: 'evt-2',
        action: 'CONTRACT_FORMALIZED',
        actorUserId: 'user-caja',
        createdAt: new Date('2026-11-30T10:20:00.000Z'),
        changes: { contractNumber: 'CTR-001' },
      },
      {
        id: 'evt-3',
        action: 'DELIVERY_COMPLETED',
        actorUserId: 'user-entrega',
        createdAt: deliveryTime,
        changes: { fuelLevel: 'FULL' },
      },
    ]);

    nameResolverMock.resolveNames.mockResolvedValueOnce(
      new Map([
        ['user-asesor', 'Rosa Ramos'],
        ['user-caja', 'Diego Morales'],
        ['user-entrega', 'Luis Silva'],
      ]),
    );

    const result = await handler.execute({
      organizationId: 'org-1',
      companyId: 'comp-1',
      branchId: 'branch-1',
      firebaseUid: 'user-admin',
      roleId: 'GERENCIA',
      entityType: 'rental',
      entityId: 'rent-123',
    });

    expect(result.entityType).toBe('rental');
    expect(result.entityId).toBe('rent-123');
    expect(result.total).toBe(3);
    expect(result.durationMinutes).toBe(45); // 10:00 a 10:45 = 45 min
    expect(result.items).toHaveLength(3);

    expect(result.items[0]).toEqual({
      id: 'evt-1',
      action: 'Alquiler creado',
      rawAction: 'RENTAL_CREATED',
      actorUserId: 'user-asesor',
      actorEmail: null,
      actorName: 'Rosa Ramos',
      occurredAt: now.toISOString(),
      details: null,
    });

    expect(result.items[1].action).toBe('Contrato formalizado y pagos registrados');
    expect(result.items[1].actorName).toBe('Diego Morales');

    expect(result.items[2].action).toBe('Vehículo entregado al cliente');
    expect(result.items[2].actorName).toBe('Luis Silva');
  });

  it('resuelve línea de tiempo para devoluciones incluyendo eventos asociados de rental', async () => {
    matrixAuthMock.assertAllowed.mockResolvedValueOnce(undefined);

    prismaMock.rentalReturn.findFirst.mockResolvedValueOnce({
      rentalId: 'rental-99',
      createdAt: new Date('2026-11-30T12:00:00.000Z'),
      closedAt: new Date('2026-11-30T12:30:00.000Z'),
      receivedAt: new Date('2026-11-30T12:00:00.000Z'),
      status: 'CERRADA',
    });

    prismaMock.auditEvent.count.mockResolvedValueOnce(2);

    prismaMock.auditEvent.findMany.mockResolvedValueOnce([
      {
        id: 'evt-ret-1',
        action: 'RETURN_PROVISIONAL_RECEIVED',
        actorUserId: 'user-recep',
        createdAt: new Date('2026-11-30T12:00:00.000Z'),
        changes: null,
      },
      {
        id: 'evt-ret-2',
        action: 'RETURN_CLOSED',
        actorUserId: 'user-recep',
        createdAt: new Date('2026-11-30T12:30:00.000Z'),
        changes: null,
      },
    ]);

    nameResolverMock.resolveNames.mockResolvedValueOnce(
      new Map([['user-recep', 'Maria Operadora']]),
    );

    const result = await handler.execute({
      organizationId: 'org-1',
      companyId: 'comp-1',
      branchId: 'branch-1',
      firebaseUid: 'user-admin',
      roleId: 'GERENCIA',
      entityType: 'return',
      entityId: 'ret-10',
    });

    expect(result.total).toBe(2);
    expect(result.durationMinutes).toBe(30);
    expect(result.items[0].action).toBe('Recepción provisional de vehículo registrada');
    expect(result.items[1].action).toBe('Devolución cerrada');
    expect(result.items[0].actorName).toBe('Maria Operadora');
  });

  it('2026-12-04: expone RESERVATION_HOLD_EXPIRED en la línea de tiempo de reserva con actor Sistema', async () => {
    matrixAuthMock.assertAllowed.mockResolvedValueOnce(undefined);
    prismaMock.reservation = {
      findFirst: jest.fn().mockResolvedValueOnce({
        createdAt: new Date('2026-12-04T10:00:00.000Z'),
        confirmedAt: null,
      }),
    };
    prismaMock.auditEvent.count.mockResolvedValueOnce(1);
    prismaMock.auditEvent.findMany.mockResolvedValueOnce([
      {
        id: 'evt-hold-exp-1',
        action: 'RESERVATION_HOLD_EXPIRED',
        actorUserId: null,
        createdAt: new Date('2026-12-04T10:30:00.000Z'),
        changes: {
          vehicleId: 'veh-qa-1',
          holdExpiredAt: '2026-12-04T10:30:00.000Z',
          reason: 'HOLD_EXPIRED',
        },
      },
    ]);
    nameResolverMock.resolveNames.mockResolvedValueOnce(new Map());

    const result = await handler.execute({
      organizationId: 'org-1',
      companyId: 'comp-1',
      branchId: 'branch-1',
      firebaseUid: 'user-admin',
      roleId: 'GERENCIA',
      entityType: 'reservation',
      entityId: 'res-qa-1',
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      rawAction: 'RESERVATION_HOLD_EXPIRED',
      action: 'Bloqueo temporal vencido (vehículo liberado)',
      actorUserId: null,
      actorName: 'Sistema',
    });
  });
});
