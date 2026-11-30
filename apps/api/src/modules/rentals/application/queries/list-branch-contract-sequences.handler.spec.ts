import { ListBranchContractSequencesHandler } from './list-branch-contract-sequences.handler';
import { ListBranchContractSequencesQuery } from './list-branch-contract-sequences.query';
import { NotFoundException } from '@nestjs/common';

describe('ListBranchContractSequencesHandler (T8 - Auditoría y Secuencia de Contratos por Sede)', () => {
  const branchData = {
    id: 'branch-1',
    companyId: 'comp-1',
    name: 'Sede Lima Aeropuerto',
  };

  const sequenceData = {
    companyId: 'comp-1',
    branchId: 'branch-1',
    lastNumber: 3,
  };

  const contractsData = [
    {
      id: 'contract-1',
      rentalId: 'rent-1',
      correlativeNumber: 'LIM-000001',
      sequenceNumber: 1,
      printCount: 1,
      isVoided: false,
      voidReason: null,
      printedBy: 'uid-1',
      printedAt: new Date(),
    },
    {
      id: 'contract-3',
      rentalId: 'rent-3',
      correlativeNumber: 'LIM-000003',
      sequenceNumber: 3,
      printCount: 2,
      isVoided: true,
      voidReason: 'Error en fecha',
      printedBy: 'uid-2',
      printedAt: new Date(),
    },
  ];

  function buildDeps(options: { branch?: any; sequence?: any; contracts?: any[] } = {}) {
    const prisma = {
      branch: {
        findFirst: jest.fn().mockResolvedValue(options.branch !== undefined ? options.branch : branchData),
      },
      branchContractSequence: {
        findUnique: jest.fn().mockResolvedValue(options.sequence !== undefined ? options.sequence : sequenceData),
      },
      rentalContract: {
        findMany: jest.fn().mockResolvedValue(options.contracts !== undefined ? options.contracts : contractsData),
      },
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

    const handler = new ListBranchContractSequencesHandler(prisma, workContext, matrixAuth);

    return { handler, prisma, workContext, matrixAuth };
  }

  it('lista correctamente los contratos emitidos en la sede y detecta correlativos faltantes (gaps)', async () => {
    const { handler } = buildDeps();

    const result = await handler.execute(
      new ListBranchContractSequencesQuery('uid-1', 'comp-1', 'branch-1'),
    );

    expect(result.branchId).toBe('branch-1');
    expect(result.branchName).toBe('Sede Lima Aeropuerto');
    expect(result.lastSequenceNumber).toBe(3);
    expect(result.issuedContracts).toHaveLength(2);
    // El número 2 falta entre 1 y 3
    expect(result.detectedGaps).toEqual([2]);
    expect(result.issuedContracts[0].correlativeNumber).toBe('LIM-000001');
    expect(result.issuedContracts[1].isVoided).toBe(true);
  });

  it('lanza 404 si la sede no existe o no pertenece a la empresa', async () => {
    const { handler } = buildDeps({ branch: null });

    await expect(
      handler.execute(new ListBranchContractSequencesQuery('uid-1', 'comp-1', 'branch-no-existe')),
    ).rejects.toThrow(NotFoundException);
  });
});
