import { ReopenContractingHandler } from './reopen-contracting.handler';
import { ReopenContractingCommand } from './reopen-contracting.command';
import {
  RentalAlreadyActiveError,
  RentalStateConflictError,
  RentalVersionConflictError,
  ReopenReasonRequiredError,
} from '../../domain/rental-errors';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

describe('ReopenContractingHandler (T9 - Reapertura Autorizada por Gerencia)', () => {
  const fakeTx = {
    rentalContract: {
      update: jest.fn().mockImplementation(async ({ data }) => ({ id: 'contract-1', ...data })),
    },
    rental: {
      update: jest.fn().mockImplementation(async ({ data }) => ({
        id: 'rent-1',
        status: data.status,
        version: 5,
        contractRequiresRecheck: data.contractRequiresRecheck,
        contract: { id: 'contract-1', status: 'DRAFT', fingerprintTaken: false, signedAt: null },
        deposit: { id: 'dep-1', originalAmount: '500.00', payment: { amount: '500.00' } },
        payments: [{ id: 'pay-1', amount: '300.00', status: 'PAID' }],
        customer: { fullName: 'Juan Perez', documentNumber: '11223344' },
        vehicle: { plate: 'ABC-123', brand: 'Toyota', model: 'Corolla' },
        parties: [],
      })),
    },
  };

  const baseRental: any = {
    id: 'rent-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    version: 4,
    status: 'PENDING_DELIVERY',
    contract: {
      id: 'contract-1',
      correlativeNumber: 'LIM-000120',
      sequenceNumber: 120,
      isVoided: false,
      signedAt: new Date(),
      fingerprintTaken: true,
      status: 'SIGNED',
    },
    deposit: {
      id: 'dep-1',
      originalAmount: '500.00',
      payment: { amount: '500.00', method: 'EFECTIVO' },
    },
    payments: [{ id: 'pay-1', amount: '300.00', status: 'PAID' }],
    customer: { fullName: 'Juan Perez', documentNumber: '11223344' },
    vehicle: { plate: 'ABC-123', brand: 'Toyota', model: 'Corolla' },
    parties: [],
  };

  function buildDeps(options: { role?: string; rental?: any } = {}) {
    const role = options.role ?? 'GERENCIA';
    const rental = options.rental !== undefined ? options.rental : baseRental;

    const prisma = {
      rental: {
        findFirst: jest.fn().mockResolvedValue(rental),
      },
      $transaction: jest.fn(async (callback: any) => callback(fakeTx)),
    } as any;

    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        roleId: role,
      }),
    } as any;

    const matrixAuth = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    } as any;

    const auditRepository = {
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
    } as any;

    const outboxRepository = {
      publish: jest.fn().mockResolvedValue(undefined),
    } as any;

    const clock = {
      now: jest.fn().mockReturnValue(new Date('2026-11-30T10:00:00Z')),
    } as any;

    const handler = new ReopenContractingHandler(
      prisma,
      workContext,
      matrixAuth,
      auditRepository,
      outboxRepository,
      clock,
    );

    return { handler, prisma, workContext, matrixAuth, auditRepository, outboxRepository, clock };
  }

  it('reabre exitosamente desde PENDING_DELIVERY: anula correlativo, exige nueva firma/huella, conserva pagos y vuelve a CONTRACTING', async () => {
    const { handler, auditRepository, outboxRepository } = buildDeps({ role: 'GERENCIA' });

    const result = await handler.execute(
      new ReopenContractingCommand(
        'rent-1',
        'uid-gerente',
        'comp-1',
        'branch-1',
        4,
        'Cliente solicita cambio de vehiculo de ultimo minuto',
      ),
    );

    expect(result.status).toBe('CONTRACTING');
    expect(result.contractRequiresRecheck).toBe(true);

    // Anulación de número de contrato
    expect(fakeTx.rentalContract.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'contract-1' },
        data: expect.objectContaining({
          isVoided: true,
          voidReason: 'Reapertura autorizada por Gerencia: Cliente solicita cambio de vehiculo de ultimo minuto',
          voidedBy: 'uid-gerente',
        }),
      }),
    );

    // Reset de firma y huella en contrato
    expect(fakeTx.rentalContract.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'contract-1' },
        data: expect.objectContaining({
          status: 'PENDING',
          signedAt: null,
          fingerprintTaken: false,
        }),
      }),
    );

    // Auditoría de reapertura y anulación
    expect(auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'RENTAL_CONTRACTING_REOPENED',
        changes: expect.objectContaining({
          previousStatus: 'PENDING_DELIVERY',
          newStatus: 'CONTRACTING',
          reason: 'Cliente solicita cambio de vehiculo de ultimo minuto',
        }),
      }),
      fakeTx,
    );

    // Outbox publicado
    expect(outboxRepository.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'RentalContractingReopened.v1',
      }),
      fakeTx,
    );
  });

  it('rechaza reapertura si el rol no es GERENCIA (ROLE_NOT_ALLOWED)', async () => {
    const { handler } = buildDeps({ role: 'FRONT_OFFICE' });

    await expect(
      handler.execute(
        new ReopenContractingCommand(
          'rent-1',
          'uid-operador',
          'comp-1',
          'branch-1',
          4,
          'Intento de reapertura por counter',
        ),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rechaza reapertura si el motivo tiene menos de 5 caracteres con 400 REASON_REQUIRED', async () => {
    const { handler } = buildDeps({ role: 'GERENCIA' });

    await expect(
      handler.execute(
        new ReopenContractingCommand('rent-1', 'uid-gerente', 'comp-1', 'branch-1', 4, 'abc'),
      ),
    ).rejects.toThrow(ReopenReasonRequiredError);
  });

  it('bloquea reapertura si el alquiler ya esta en ACTIVE con 422 RENTAL_ALREADY_ACTIVE', async () => {
    const { handler } = buildDeps({
      role: 'GERENCIA',
      rental: { ...baseRental, status: 'ACTIVE' },
    });

    await expect(
      handler.execute(
        new ReopenContractingCommand(
          'rent-1',
          'uid-gerente',
          'comp-1',
          'branch-1',
          4,
          'Vehiculo ya salio de la sede',
        ),
      ),
    ).rejects.toThrow(RentalAlreadyActiveError);
  });

  it('rechaza reapertura si el alquiler esta en CONTRACTING con RentalStateConflictError', async () => {
    const { handler } = buildDeps({
      role: 'GERENCIA',
      rental: { ...baseRental, status: 'CONTRACTING' },
    });

    await expect(
      handler.execute(
        new ReopenContractingCommand(
          'rent-1',
          'uid-gerente',
          'comp-1',
          'branch-1',
          4,
          'Aun no ha sido formalizado',
        ),
      ),
    ).rejects.toThrow(RentalStateConflictError);
  });

  it('rechaza reapertura si hay conflicto de version con RENTAL_VERSION_CONFLICT', async () => {
    const { handler } = buildDeps({ role: 'GERENCIA' });

    await expect(
      handler.execute(
        new ReopenContractingCommand(
          'rent-1',
          'uid-gerente',
          'comp-1',
          'branch-1',
          999, // Version errada
          'Motivo valido largo',
        ),
      ),
    ).rejects.toThrow(RentalVersionConflictError);
  });

  it('lanza 404 si el alquiler no existe', async () => {
    const { handler } = buildDeps({ role: 'GERENCIA', rental: null });

    await expect(
      handler.execute(
        new ReopenContractingCommand(
          'rent-inexistente',
          'uid-gerente',
          'comp-1',
          'branch-1',
          1,
          'Motivo valido largo',
        ),
      ),
    ).rejects.toThrow(NotFoundException);
  });
});
