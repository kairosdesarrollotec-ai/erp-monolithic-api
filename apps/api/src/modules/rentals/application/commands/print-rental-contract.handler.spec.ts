import { PrintRentalContractHandler, formatContractCorrelative } from './print-rental-contract.handler';
import { PrintRentalContractCommand } from './print-rental-contract.command';
import { VoidContractNumberHandler } from './void-contract-number.handler';
import { VoidContractNumberCommand } from './void-contract-number.command';
import { ListBranchContractSequencesHandler } from '../queries/list-branch-contract-sequences.handler';
import { ListBranchContractSequencesQuery } from '../queries/list-branch-contract-sequences.query';
import { CompleteDeliveryHandler } from './complete-delivery.handler';
import { CompleteDeliveryCommand } from './complete-delivery.command';
import { toRentalResponse } from '../../presentation/http/rental.mapper';
import type { RentalRecord } from '../ports/rental-repository.port';
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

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

    // Nuevo correlativo (2, nunca reutiliza 1), vuelve a estado vigente y printType = REISSUE
    expect(reissued.correlativeNumber).toBe('LIMA-000002');
    expect(reissued.sequenceNumber).toBe(2);
    expect(reissued.reissuedFromCorrelative).toBe('LIMA-000001');
    expect(reissued.printType).toBe('REISSUE');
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

  it('R1 (ciclo completo): imprimir -> anular -> complete-delivery (422) -> reemitir -> GET /rentals/{id} + contract-sequences (1 fila) -> complete-delivery OK', async () => {
    let lastSeq = 0;
    const now = new Date('2026-12-03T15:00:00Z');
    const state: { status: 'PENDING_DELIVERY' | 'ACTIVE'; version: number; contract: Record<string, any> } = {
      status: 'PENDING_DELIVERY',
      version: 4,
      contract: {
        id: 'cont-r1-qa',
        rentalId: 'rent-r1-qa',
        templateId: 'tpl-1',
        documentRef: 'CONTRATO-rent-r1-',
        status: 'SIGNED',
        signedAt: now,
        contractVariant: 'NATURAL_NO_DRIVER',
        depositRequired: false,
        reservationCreditExcess: '0.00',
        fingerprintTaken: true,
        fingerprintMarkedBy: UID,
        fingerprintMarkedAt: now,
        correlativeNumber: null as string | null,
        sequenceNumber: null as number | null,
        printCount: 0,
        printedAt: null as Date | null,
        printedBy: null as string | null,
        isVoided: false,
        voidReason: null as string | null,
        voidedBy: null as string | null,
        voidedAt: null as Date | null,
        voidedHistory: null as any,
        createdAt: now,
      },
    };

    const buildRecordSnapshot = (): RentalRecord => ({
      id: 'rent-r1-qa',
      organizationId: ORGANIZATION,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      inquiryId: null,
      reservationId: 'res-r1-qa',
      customerId: 'cust-qa',
      customerName: 'Cliente QA R1',
      customerDocNumber: '44556677',
      customerDocumentType: 'DNI',
      customerNationality: 'PERUANO',
      vehicleId: 'veh-qa',
      vehiclePlate: 'QA-123',
      vehicleBrand: 'Kia',
      vehicleModel: 'Rio',
      vehicleDepositMinimum: 500,
      planCode: 'LIBRE',
      status: state.status,
      startAt: now,
      expectedEndAt: new Date('2026-12-06T15:00:00Z'),
      alcoholTestResult: 'FAVORABLE',
      createdAt: now,
      createdBy: UID,
      updatedAt: now,
      updatedBy: UID,
      version: state.version,
      contract: { ...state.contract } as any,
      deposit: null,
      parties: [],
    });

    const txMock = {
      $queryRaw: jest.fn().mockImplementation(() => {
        lastSeq += 1;
        return Promise.resolve([{ last_number: lastSeq }]);
      }),
      rentalContract: {
        update: jest.fn().mockImplementation(({ data }) => {
          Object.assign(state.contract, data);
          return Promise.resolve({ ...state.contract });
        }),
      },
      contractPrintLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-qa' }),
      },
    };

    const prisma = {
      rental: {
        findFirst: jest.fn().mockImplementation(() =>
          Promise.resolve({ id: 'rent-r1-qa', status: state.status, contract: { ...state.contract }, branch: { name: 'Lima' } }),
        ),
      },
      branch: {
        findFirst: jest.fn().mockResolvedValue({ id: BRANCH, name: 'Lima' }),
      },
      branchContractSequence: {
        findUnique: jest.fn().mockImplementation(() => Promise.resolve({ lastNumber: lastSeq })),
      },
      rentalContract: {
        findMany: jest.fn().mockImplementation(() =>
          Promise.resolve(state.contract.sequenceNumber ? [{ ...state.contract }] : []),
        ),
      },
      $transaction: jest.fn((cb) => cb(txMock)),
    } as any;

    const rentalsRepo = {
      findById: jest.fn().mockImplementation(() => Promise.resolve(buildRecordSnapshot())),
      completeDelivery: jest.fn().mockImplementation(async () => {
        state.status = 'ACTIVE';
        state.version += 1;
        return buildRecordSnapshot();
      }),
    } as any;

    const printHandler = new PrintRentalContractHandler(prisma, mockWorkContext, mockMatrixAuth, mockAuditRepo, mockClock);
    const voidHandler = new VoidContractNumberHandler(prisma, mockWorkContext, mockMatrixAuth, mockAuditRepo, mockClock);
    const sequencesHandler = new ListBranchContractSequencesHandler(prisma, mockWorkContext, mockMatrixAuth);
    const deliveryHandler = new CompleteDeliveryHandler(
      rentalsRepo,
      { updateStatus: jest.fn().mockResolvedValue(undefined) } as any,
      mockWorkContext,
      mockMatrixAuth,
      { run: (fn: any) => fn({}) } as any,
      mockAuditRepo,
      { publish: jest.fn().mockResolvedValue(undefined) } as any,
      { countByType: jest.fn().mockResolvedValue({ photos: 35, videos: 3 }) } as any,
      { assertVehicleAvailable: jest.fn().mockResolvedValue(undefined), resolveWindow: jest.fn() } as any,
      mockClock,
    );

    // Paso 1: Primera impresión -> ISSUED, LIMA-000001
    const first = await printHandler.execute(new PrintRentalContractCommand('rent-r1-qa', UID, COMPANY, BRANCH, false));
    expect(first.printType).toBe('FIRST_PRINT');
    expect(first.correlativeNumber).toBe('LIMA-000001');
    const afterPrint = toRentalResponse(buildRecordSnapshot());
    expect(afterPrint.contractStatus).toBe('ISSUED');
    expect(afterPrint.contractNumber).toBe('LIMA-000001');
    expect(afterPrint.contractPrintCount).toBe(1);
    expect(afterPrint.contract?.contractStatus).toBe('ISSUED');
    expect(afterPrint.contract?.contractNumber).toBe('LIMA-000001');
    expect(afterPrint.contract?.contractPrintCount).toBe(1);

    // Paso 2: Anular -> VOIDED con motivo y fecha; complete-delivery bloqueado con 422 CONTRACT_NUMBER_REQUIRED
    await voidHandler.execute(new VoidContractNumberCommand('rent-r1-qa', UID, COMPANY, BRANCH, 'Motivo anulación QA R1'));
    const afterVoid = toRentalResponse(buildRecordSnapshot());
    expect(afterVoid.contractStatus).toBe('VOIDED');
    expect(afterVoid.contractNumber).toBe('LIMA-000001');
    expect(afterVoid.contractVoidReason).toBe('Motivo anulación QA R1');
    expect(afterVoid.contractVoidedAt).toBe(fixedDate.toISOString());
    expect(afterVoid.contract?.contractStatus).toBe('VOIDED');
    expect(afterVoid.contract?.contractNumber).toBe('LIMA-000001');
    expect(afterVoid.contract?.contractVoidReason).toBe('Motivo anulación QA R1');
    expect(afterVoid.contract?.contractVoidedAt).toBe(fixedDate.toISOString());

    await expect(
      deliveryHandler.execute(new CompleteDeliveryCommand('rent-r1-qa', UID, COMPANY, BRANCH, 4, 35, 3)),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'CONTRACT_NUMBER_REQUIRED' },
    });

    // Paso 3: Reemitir -> REISSUE, LIMA-000002, reissuedFromCorrelative = LIMA-000001, GET /rentals/{id} ISSUED y contract-sequences con 1 sola fila
    const reissued = await printHandler.execute(new PrintRentalContractCommand('rent-r1-qa', UID, COMPANY, BRANCH, false));
    expect(reissued.printType).toBe('REISSUE');
    expect(reissued.correlativeNumber).toBe('LIMA-000002');
    expect(reissued.reissuedFromCorrelative).toBe('LIMA-000001');

    const afterReissue = toRentalResponse(buildRecordSnapshot());
    expect(afterReissue.contractStatus).toBe('ISSUED');
    expect(afterReissue.contractNumber).toBe('LIMA-000002');
    expect(afterReissue.contractVoidedAt).toBeNull();
    expect(afterReissue.contractVoidReason).toBeNull();
    expect(afterReissue.contractPrintCount).toBe(1);
    expect(afterReissue.contract?.contractStatus).toBe('ISSUED');
    expect(afterReissue.contract?.contractNumber).toBe('LIMA-000002');
    expect(afterReissue.contract?.contractVoidedAt).toBeNull();
    expect(afterReissue.contract?.contractVoidReason).toBeNull();
    expect(afterReissue.contract?.contractPrintCount).toBe(1);

    const sequences = await sequencesHandler.execute(new ListBranchContractSequencesQuery(UID, COMPANY, BRANCH));
    expect(sequences.issuedContracts).toHaveLength(1);
    expect(sequences.issuedContracts[0]).toMatchObject({
      rentalId: 'rent-r1-qa',
      correlativeNumber: 'LIMA-000002',
      isVoided: false,
      voidedHistory: [expect.objectContaining({ correlativeNumber: 'LIMA-000001' })],
    });
    expect(sequences.detectedGaps).toEqual([]);

    // Paso 4: Confirmar entrega -> OK (ACTIVE)
    const delivered = await deliveryHandler.execute(
      new CompleteDeliveryCommand('rent-r1-qa', UID, COMPANY, BRANCH, 4, 35, 3),
    );
    expect(delivered.status).toBe('ACTIVE');
    expect(UnprocessableEntityException).toBeDefined();
  });

  it('R2: permite reemisión regularizadora en alquiler ACTIVE con contrato anulado y la bloquea en CLOSED/CANCELLED', async () => {
    let lastSeq = 2;
    const contract: Record<string, any> = {
      id: 'cont-r2-qa',
      correlativeNumber: 'CASA-000002',
      sequenceNumber: 2,
      printCount: 1,
      isVoided: true,
      voidReason: 'Anulado antes del guardia nuevo (QA)',
      voidedBy: UID,
      voidedAt: fixedDate,
      voidedHistory: null,
    };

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
        create: jest.fn().mockResolvedValue({ id: 'log-r2' }),
      },
    };

    const prisma = {
      rental: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rent-r2-active-qa',
          status: 'ACTIVE',
          contract: { ...contract },
          branch: { name: 'Casa Principal' },
        }),
      },
      $transaction: jest.fn((cb) => cb(txMock)),
    } as any;

    mockAuditRepo.recordRentalEvent.mockClear();
    const handler = new PrintRentalContractHandler(prisma, mockWorkContext, mockMatrixAuth, mockAuditRepo, mockClock);

    // En ACTIVE sí permite regularizar y audita CONTRACT_NUMBER_REISSUED con isRegularization = true
    const reissued = await handler.execute(
      new PrintRentalContractCommand('rent-r2-active-qa', UID, COMPANY, BRANCH, false),
    );
    expect(reissued.printType).toBe('REISSUE');
    expect(reissued.correlativeNumber).toBe('CASA-000003');
    expect(reissued.reissuedFromCorrelative).toBe('CASA-000002');
    expect(mockAuditRepo.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_NUMBER_REISSUED',
        changes: expect.objectContaining({
          rentalStatus: 'ACTIVE',
          isRegularization: true,
          previousCorrelativeNumber: 'CASA-000002',
          correlativeNumber: 'CASA-000003',
        }),
      }),
      txMock,
    );

    // En CLOSED y CANCELLED debe rechazar con 409 RENTAL_STATE_CONFLICT
    for (const forbiddenStatus of ['CLOSED', 'CANCELLED'] as const) {
      prisma.rental.findFirst.mockResolvedValueOnce({
        id: `rent-r2-${forbiddenStatus.toLowerCase()}`,
        status: forbiddenStatus,
        contract: { ...contract, isVoided: true, correlativeNumber: 'CASA-000003' },
        branch: { name: 'Casa Principal' },
      });
      await expect(
        handler.execute(
          new PrintRentalContractCommand(`rent-r2-${forbiddenStatus.toLowerCase()}`, UID, COMPANY, BRANCH, false),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'RENTAL_STATE_CONFLICT', retryable: false },
      });
    }
  });
});
