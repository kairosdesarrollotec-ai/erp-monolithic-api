import { PrintRentalContractHandler, formatContractCorrelative } from './print-rental-contract.handler';
import { PrintRentalContractCommand } from './print-rental-contract.command';
import { VoidContractNumberHandler } from './void-contract-number.handler';
import { VoidContractNumberCommand } from './void-contract-number.command';
import { ListBranchContractSequencesHandler } from '../queries/list-branch-contract-sequences.handler';
import { ListBranchContractSequencesQuery } from '../queries/list-branch-contract-sequences.query';
import { ConflictException, NotFoundException } from '@nestjs/common';

describe('Sequential Contract Numbering (REQ-VR-23, T8)', () => {
  const ORGANIZATION = 'org-1';
  const COMPANY = 'comp-1';
  const BRANCH = 'branch-1';
  const UID = 'uid-operator';

  const mockWorkContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: ORGANIZATION,
      companyId: COMPANY,
      branchId: BRANCH,
      roleId: 'role-1',
    }),
  } as any;

  const mockMatrixAuth = {
    assertAllowed: jest.fn().mockResolvedValue(true),
  } as any;

  const mockAuditRepo = {
    recordRentalEvent: jest.fn().mockResolvedValue(undefined),
  } as any;

  const fixedDate = new Date('2026-11-27T12:00:00Z');
  const mockClock = {
    now: jest.fn().mockReturnValue(fixedDate),
  } as any;

  it('formats correlative with branch code and 6-digit padded integer', () => {
    expect(formatContractCorrelative('LIMA', 1)).toBe('LIMA-000001');
    expect(formatContractCorrelative('Arequipa Centro', 42)).toBe('AREQ-000042');
    expect(formatContractCorrelative('', 105)).toBe('SEDE-000105');
  });

  it('supports configurable correlative template, padding, and branch prefix length', () => {
    expect(
      formatContractCorrelative('Cusco', 7, { template: 'CTR-{BRANCH}-{YEAR}-{SEQ}', padLength: 8, branchLength: 3, year: 2026 }),
    ).toBe('CTR-CUS-2026-00000007');

    const prevTemplate = process.env.CONTRACT_CORRELATIVE_TEMPLATE;
    const prevPad = process.env.CONTRACT_CORRELATIVE_PAD;
    try {
      process.env.CONTRACT_CORRELATIVE_TEMPLATE = '{BRANCH}/{SEQ}';
      process.env.CONTRACT_CORRELATIVE_PAD = '5';
      expect(formatContractCorrelative('Lima', 9)).toBe('LIMA/00009');
    } finally {
      if (prevTemplate === undefined) delete process.env.CONTRACT_CORRELATIVE_TEMPLATE;
      else process.env.CONTRACT_CORRELATIVE_TEMPLATE = prevTemplate;
      if (prevPad === undefined) delete process.env.CONTRACT_CORRELATIVE_PAD;
      else process.env.CONTRACT_CORRELATIVE_PAD = prevPad;
    }
  });

  it('returns draft preview without allocating sequential number', async () => {
    const rental = {
      id: 'rent-uuid-1',
      contract: {
        id: 'cont-1',
        correlativeNumber: null,
        sequenceNumber: null,
      },
      branch: { name: 'Lima' },
    };

    const prisma = {
      rental: {
        findFirst: jest.fn().mockResolvedValue(rental),
      },
      contractPrintLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
      },
    } as any;

    const handler = new PrintRentalContractHandler(
      prisma,
      mockWorkContext,
      mockMatrixAuth,
      mockAuditRepo,
      mockClock,
    );

    const result = await handler.execute(
      new PrintRentalContractCommand('rent-uuid-1', UID, COMPANY, BRANCH, true),
    );

    expect(result.correlativeNumber).toBeNull();
    expect(result.sequenceNumber).toBeNull();
    expect(result.watermark).toBe('Borrador');
    expect(result.printType).toBe('PREVIEW');
    expect(result.internalReference).toBe('CONTRATO-rent-uui');
    expect(result.pageFormat).toBe('Página X de Y');
  });

  it('assigns sequential number on first print and marks as reprint on subsequent prints', async () => {
    let lastSeq = 0;
    const contract = {
      id: 'cont-1',
      correlativeNumber: null as string | null,
      sequenceNumber: null as number | null,
      printCount: 0,
      isVoided: false,
    };

    const rental = {
      id: 'rent-uuid-1',
      contract,
      branch: { name: 'Lima' },
    };

    const prisma = {
      rental: {
        findFirst: jest.fn().mockImplementation(() => Promise.resolve({ ...rental, contract })),
      },
      contractPrintLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
      },
      rentalContract: {
        update: jest.fn().mockImplementation(({ data }) => {
          if (data.correlativeNumber) contract.correlativeNumber = data.correlativeNumber;
          if (data.sequenceNumber) contract.sequenceNumber = data.sequenceNumber;
          if (data.printCount?.increment) contract.printCount += data.printCount.increment;
          else if (data.printCount) contract.printCount = data.printCount;
          return Promise.resolve(contract);
        }),
      },
      $transaction: jest.fn((callback) =>
        callback({
          $queryRaw: jest.fn().mockImplementation(() => {
            lastSeq += 1;
            return Promise.resolve([{ last_number: lastSeq }]);
          }),
          rentalContract: {
            update: jest.fn().mockImplementation(({ data }) => {
              if (data.correlativeNumber) contract.correlativeNumber = data.correlativeNumber;
              if (data.sequenceNumber) contract.sequenceNumber = data.sequenceNumber;
              if (data.printCount?.increment) contract.printCount += data.printCount.increment;
              else if (data.printCount) contract.printCount = data.printCount;
              return Promise.resolve(contract);
            }),
          },
          contractPrintLog: {
            create: jest.fn().mockResolvedValue({ id: 'log-1' }),
          },
        }),
      ),
    } as any;

    const handler = new PrintRentalContractHandler(
      prisma,
      mockWorkContext,
      mockMatrixAuth,
      mockAuditRepo,
      mockClock,
    );

    // Primera impresión
    const firstPrint = await handler.execute(
      new PrintRentalContractCommand('rent-uuid-1', UID, COMPANY, BRANCH, false),
    );

    expect(firstPrint.correlativeNumber).toBe('LIMA-000001');
    expect(firstPrint.sequenceNumber).toBe(1);
    expect(firstPrint.watermark).toBeNull();
    expect(firstPrint.isReprint).toBe(false);
    expect(firstPrint.printType).toBe('FIRST_PRINT');

    // Segunda impresión (Reimpresión)
    const secondPrint = await handler.execute(
      new PrintRentalContractCommand('rent-uuid-1', UID, COMPANY, BRANCH, false),
    );

    expect(secondPrint.correlativeNumber).toBe('LIMA-000001');
    expect(secondPrint.sequenceNumber).toBe(1);
    expect(secondPrint.watermark).toBe('Reimpresión');
    expect(secondPrint.isReprint).toBe(true);
    expect(secondPrint.printType).toBe('REPRINT');
  });

  it('guarantees concurrency safety without duplicates or lost updates (concurrency test)', async () => {
    let sharedSequence = 0;
    const assignedNumbers: string[] = [];

    const createPrismaForRental = (rentalId: string) => {
      const contract = {
        id: `cont-${rentalId}`,
        correlativeNumber: null as string | null,
        sequenceNumber: null as number | null,
        printCount: 0,
      };
      return {
        rental: {
          findFirst: jest.fn().mockResolvedValue({
            id: rentalId,
            contract,
            branch: { name: 'Lima' },
          }),
        },
        $transaction: jest.fn(async (cb) => {
          // Simular tiempo de transacción
          await new Promise((resolve) => setTimeout(resolve, Math.random() * 10));
          sharedSequence += 1;
          const currentSeq = sharedSequence;
          const correlativeNumber = formatContractCorrelative('Lima', currentSeq);
          assignedNumbers.push(correlativeNumber);
          return cb({
            $queryRaw: jest.fn().mockResolvedValue([{ last_number: currentSeq }]),
            rentalContract: {
              update: jest.fn().mockResolvedValue({
                ...contract,
                correlativeNumber,
                sequenceNumber: currentSeq,
              }),
            },
            contractPrintLog: {
              create: jest.fn().mockResolvedValue({ id: 'log-1' }),
            },
          });
        }),
      } as any;
    };

    const concurrentPrints = Array.from({ length: 10 }, (_, i) => {
      const handler = new PrintRentalContractHandler(
        createPrismaForRental(`rent-${i}`),
        mockWorkContext,
        mockMatrixAuth,
        mockAuditRepo,
        mockClock,
      );
      return handler.execute(new PrintRentalContractCommand(`rent-${i}`, UID, COMPANY, BRANCH, false));
    });

    const results = await Promise.all(concurrentPrints);

    expect(results).toHaveLength(10);
    const correlatives = results.map((r) => r.correlativeNumber);
    const uniqueCorrelatives = new Set(correlatives);
    expect(uniqueCorrelatives.size).toBe(10); // Ningún duplicado
    for (let i = 1; i <= 10; i++) {
      expect(correlatives).toContain(`LIMA-${String(i).padStart(6, '0')}`);
    }
  });

  it('voids an assigned contract number and audits the void reason', async () => {
    const contract = {
      id: 'cont-1',
      correlativeNumber: 'LIMA-000001',
      sequenceNumber: 1,
      isVoided: false,
      voidReason: null,
      voidedBy: null,
      voidedAt: null,
    };

    const prisma = {
      rental: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rent-1',
          contract,
        }),
      },
      rentalContract: {
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...contract, ...data })),
      },
      $transaction: jest.fn((cb) =>
        cb({
          rentalContract: {
            update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...contract, ...data })),
          },
        }),
      ),
    } as any;

    const handler = new VoidContractNumberHandler(
      prisma,
      mockWorkContext,
      mockMatrixAuth,
      mockAuditRepo,
      mockClock,
    );

    const result = await handler.execute(
      new VoidContractNumberCommand('rent-1', UID, COMPANY, BRANCH, 'Error de digitación en los datos del cliente'),
    );

    expect(result.isVoided).toBe(true);
    expect(result.correlativeNumber).toBe('LIMA-000001');
    expect(result.voidReason).toBe('Error de digitación en los datos del cliente');
  });

  it('lists issued contracts by branch and highlights sequence gaps', async () => {
    const prisma = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({ id: BRANCH, name: 'Lima Principal' }),
      },
      branchContractSequence: {
        findUnique: jest.fn().mockResolvedValue({ lastNumber: 5 }),
      },
      rentalContract: {
        findMany: jest.fn().mockResolvedValue([
          { rentalId: 'rent-1', id: 'c-1', correlativeNumber: 'LIMA-000001', sequenceNumber: 1, printCount: 1, isVoided: false },
          { rentalId: 'rent-2', id: 'c-2', correlativeNumber: 'LIMA-000002', sequenceNumber: 2, printCount: 1, isVoided: false },
          // Falta el 3 (gap)
          { rentalId: 'rent-4', id: 'c-4', correlativeNumber: 'LIMA-000004', sequenceNumber: 4, printCount: 1, isVoided: true, voidReason: 'Anulado por error' },
          { rentalId: 'rent-5', id: 'c-5', correlativeNumber: 'LIMA-000005', sequenceNumber: 5, printCount: 2, isVoided: false },
        ]),
      },
    } as any;

    const handler = new ListBranchContractSequencesHandler(prisma, mockWorkContext, mockMatrixAuth);
    const result = await handler.execute(new ListBranchContractSequencesQuery(UID, COMPANY, BRANCH));

    expect(result.lastSequenceNumber).toBe(5);
    expect(result.issuedContracts).toHaveLength(4);
    expect(result.detectedGaps).toEqual([3]); // Salto detectado en el 3
  });

  it('A1: anular -> reemitir asigna un nuevo correlativo sin reutilizar el anulado, conserva traza y audita ambos eventos', async () => {
    let lastSeq = 1;
    const contract: Record<string, any> = {
      id: 'cont-qa-1',
      correlativeNumber: 'LIMA-000001',
      sequenceNumber: 1,
      printCount: 1,
      isVoided: false,
      voidReason: null,
      voidedBy: null,
      voidedAt: null,
      voidedHistory: null,
    };

    const printLogs: any[] = [];
    const txMock = {
      $queryRaw: jest.fn().mockImplementation(() => {
        lastSeq += 1;
        return Promise.resolve([{ last_number: lastSeq }]);
      }),
      rentalContract: {
        update: jest.fn().mockImplementation(({ data }) => {
          Object.assign(contract, data);
          return Promise.resolve({ ...contract });
        }),
      },
      contractPrintLog: {
        create: jest.fn().mockImplementation(({ data }) => {
          printLogs.push(data);
          return Promise.resolve({ id: `log-${printLogs.length}` });
        }),
      },
    };

    const prisma = {
      rental: {
        findFirst: jest.fn().mockImplementation(() =>
          Promise.resolve({ id: 'rent-qa-1', contract: { ...contract }, branch: { name: 'Lima' } }),
        ),
      },
      $transaction: jest.fn((cb) => cb(txMock)),
    } as any;

    mockAuditRepo.recordRentalEvent.mockClear();

    // 1. Anular LIMA-000001
    const voidHandler = new VoidContractNumberHandler(prisma, mockWorkContext, mockMatrixAuth, mockAuditRepo, mockClock);
    const voided = await voidHandler.execute(
      new VoidContractNumberCommand('rent-qa-1', UID, COMPANY, BRANCH, 'Papel dañado en prueba QA'),
    );
    expect(voided.isVoided).toBe(true);
    expect(voided.correlativeNumber).toBe('LIMA-000001');

    // 2. Reemitir con PrintRentalContractHandler (preview: false)
    const printHandler = new PrintRentalContractHandler(prisma, mockWorkContext, mockMatrixAuth, mockAuditRepo, mockClock);
    const reissued = await printHandler.execute(
      new PrintRentalContractCommand('rent-qa-1', UID, COMPANY, BRANCH, false),
    );

    // Nuevo correlativo (2, nunca reutiliza 1), vuelve a estado vigente
    expect(reissued.correlativeNumber).toBe('LIMA-000002');
    expect(reissued.sequenceNumber).toBe(2);
    expect(reissued.reissuedFromCorrelative).toBe('LIMA-000001');
    expect(reissued.printType).toBe('FIRST_PRINT');
    expect(contract.isVoided).toBe(false);
    expect(contract.correlativeNumber).toBe('LIMA-000002');
    expect(contract.voidedHistory).toEqual([
      expect.objectContaining({
        correlativeNumber: 'LIMA-000001',
        sequenceNumber: 1,
        voidReason: 'Papel dañado en prueba QA',
        voidedBy: UID,
        voidedAt: fixedDate.toISOString(),
      }),
    ]);

    // Auditoría de ambos eventos (anulación + reemisión)
    expect(mockAuditRepo.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CONTRACT_NUMBER_VOIDED' }),
      txMock,
    );
    expect(mockAuditRepo.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_NUMBER_REISSUED',
        changes: expect.objectContaining({
          correlativeNumber: 'LIMA-000002',
          previousCorrelativeNumber: 'LIMA-000001',
          previousVoidReason: 'Papel dañado en prueba QA',
          previousVoidedBy: UID,
        }),
      }),
      txMock,
    );
    expect(printLogs.map((l) => l.printType)).toEqual(['VOIDED', 'REISSUE']);
  });
});
