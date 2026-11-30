import { VoidContractNumberHandler } from './void-contract-number.handler';
import { VoidContractNumberCommand } from './void-contract-number.command';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

describe('VoidContractNumberHandler (T8 - Anulación de Número Correlativo de Contrato)', () => {
  const fakeTx = {
    rentalContract: {
      update: jest.fn().mockImplementation(async ({ data }) => ({
        id: 'contract-1',
        correlativeNumber: 'LIM-000125',
        isVoided: data.isVoided,
        voidReason: data.voidReason,
        voidedBy: data.voidedBy,
        voidedAt: data.voidedAt,
      })),
    },
  };

  const baseRental = {
    id: 'rent-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    contract: {
      id: 'contract-1',
      correlativeNumber: 'LIM-000125',
      sequenceNumber: 125,
      isVoided: false,
    },
  };

  function buildDeps(options: { rental?: any } = {}) {
    const rental = options.rental !== undefined ? options.rental : baseRental;

    const prisma = {
      rental: {
        findFirst: jest.fn().mockResolvedValue(rental),
      },
      $transaction: jest.fn(async (cb: any) => cb(fakeTx)),
    } as any;

    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        roleId: 'GERENCIA',
      }),
    } as any;

    const matrixAuth = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    } as any;

    const auditRepository = {
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
    } as any;

    const clock = {
      now: jest.fn().mockReturnValue(new Date('2026-11-30T10:00:00Z')),
    } as any;

    const handler = new VoidContractNumberHandler(
      prisma,
      workContext,
      matrixAuth,
      auditRepository,
      clock,
    );

    return { handler, prisma, workContext, matrixAuth, auditRepository, clock };
  }

  it('anula exitosamente un número de contrato con motivo válido y registra auditoría', async () => {
    const { handler, auditRepository } = buildDeps();

    const result = await handler.execute(
      new VoidContractNumberCommand(
        'rent-1',
        'uid-operador',
        'comp-1',
        'branch-1',
        'Papel membretado atascado en impresora',
      ),
    );

    expect(result.isVoided).toBe(true);
    expect(result.correlativeNumber).toBe('LIM-000125');
    expect(result.voidReason).toBe('Papel membretado atascado en impresora');
    expect(result.voidedBy).toBe('uid-operador');

    expect(fakeTx.rentalContract.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'contract-1' },
        data: expect.objectContaining({
          isVoided: true,
          voidReason: 'Papel membretado atascado en impresora',
        }),
      }),
    );

    expect(auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_NUMBER_VOIDED',
        changes: expect.objectContaining({
          correlativeNumber: 'LIM-000125',
          voidReason: 'Papel membretado atascado en impresora',
        }),
      }),
      fakeTx,
    );
  });

  it('rechaza anulación si el motivo tiene menos de 5 caracteres con 400 VOID_REASON_REQUIRED', async () => {
    const { handler } = buildDeps();

    await expect(
      handler.execute(
        new VoidContractNumberCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'err'),
      ),
    ).rejects.toMatchObject({
      response: { code: 'VOID_REASON_REQUIRED' },
    });
  });

  it('lanza 404 si el contrato no existe en el alquiler', async () => {
    const { handler } = buildDeps({ rental: { ...baseRental, contract: null } });

    await expect(
      handler.execute(
        new VoidContractNumberCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'Motivo válido'),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('lanza 409 CONTRACT_NUMBER_NOT_ASSIGNED si el contrato no tiene número asignado', async () => {
    const { handler } = buildDeps({
      rental: {
        ...baseRental,
        contract: { ...baseRental.contract, correlativeNumber: null },
      },
    });

    await expect(
      handler.execute(
        new VoidContractNumberCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'Motivo válido'),
      ),
    ).rejects.toMatchObject({
      response: { code: 'CONTRACT_NUMBER_NOT_ASSIGNED' },
    });
  });

  it('lanza 409 CONTRACT_ALREADY_VOIDED si el número ya fue anulado previamente', async () => {
    const { handler } = buildDeps({
      rental: {
        ...baseRental,
        contract: { ...baseRental.contract, isVoided: true },
      },
    });

    await expect(
      handler.execute(
        new VoidContractNumberCommand('rent-1', 'uid-1', 'comp-1', 'branch-1', 'Motivo válido'),
      ),
    ).rejects.toMatchObject({
      response: { code: 'CONTRACT_ALREADY_VOIDED' },
    });
  });
});
