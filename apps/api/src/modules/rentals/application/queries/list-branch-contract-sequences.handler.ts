import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { ListBranchContractSequencesQuery } from './list-branch-contract-sequences.query';

export interface VoidedContractHistoryItem {
  correlativeNumber: string;
  sequenceNumber: number | null;
  voidReason: string | null;
  voidedBy: string | null;
  voidedAt: string | null;
}

export interface IssuedContractSummary {
  rentalId: string;
  contractId: string;
  internalReference: string;
  correlativeNumber: string;
  sequenceNumber: number;
  printCount: number;
  isVoided: boolean;
  voidReason: string | null;
  voidedBy?: string | null;
  voidedAt?: Date | null;
  voidedHistory?: VoidedContractHistoryItem[];
  printedBy: string | null;
  printedAt: Date | null;
}

export interface ListBranchContractSequencesResult {
  companyId: string;
  branchId: string;
  branchName: string;
  lastSequenceNumber: number;
  issuedContracts: IssuedContractSummary[];
  detectedGaps: number[];
}

@Injectable()
export class ListBranchContractSequencesHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
  ) {}

  async execute(query: ListBranchContractSequencesQuery): Promise<ListBranchContractSequencesResult> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'READ', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const branch = await this.prisma.branch.findFirst({
      where: {
        id: query.branchId,
        companyId: query.companyId,
      },
    });

    if (!branch) {
      throw new NotFoundException('Sede no encontrada.');
    }

    const sequence = await this.prisma.branchContractSequence.findUnique({
      where: {
        company_branch_seq_unique: {
          companyId: query.companyId,
          branchId: query.branchId,
        },
      },
    });

    const lastSequenceNumber = sequence?.lastNumber ?? 0;

    // Obtener todos los contratos emitidos en esta sede
    const contracts = await this.prisma.rentalContract.findMany({
      where: {
        rental: {
          operatingCompanyId: query.companyId,
          branchId: query.branchId,
        },
        sequenceNumber: { not: null },
      },
      orderBy: { sequenceNumber: 'asc' },
    });

    const issuedContracts: IssuedContractSummary[] = contracts.map((c) => {
      const rawHistory = (c as unknown as { voidedHistory?: unknown }).voidedHistory;
      const history = Array.isArray(rawHistory)
        ? (rawHistory as unknown as VoidedContractHistoryItem[])
        : [];
      return {
        rentalId: c.rentalId,
        contractId: c.id,
        internalReference: `CONTRATO-${c.rentalId.slice(0, 8)}`,
        correlativeNumber: c.correlativeNumber!,
        sequenceNumber: c.sequenceNumber!,
        printCount: c.printCount,
        isVoided: c.isVoided,
        voidReason: c.voidReason,
        voidedBy: (c as { voidedBy?: string | null }).voidedBy ?? null,
        voidedAt: (c as { voidedAt?: Date | null }).voidedAt ?? null,
        ...(history.length > 0 ? { voidedHistory: history } : {}),
        printedBy: c.printedBy,
        printedAt: c.printedAt,
      };
    });

    // Detección de saltos (gaps) entre 1 y lastSequenceNumber (incluyendo números anulados previos reemitidos).
    const existingSeqNumbers = new Set<number>();
    for (const c of issuedContracts) {
      existingSeqNumbers.add(c.sequenceNumber);
      for (const prev of c.voidedHistory ?? []) {
        if (typeof prev.sequenceNumber === 'number') existingSeqNumbers.add(prev.sequenceNumber);
      }
    }
    const detectedGaps: number[] = [];
    for (let i = 1; i <= lastSequenceNumber; i++) {
      if (!existingSeqNumbers.has(i)) {
        detectedGaps.push(i);
      }
    }

    return {
      companyId: query.companyId,
      branchId: query.branchId,
      branchName: branch.name,
      lastSequenceNumber,
      issuedContracts,
      detectedGaps,
    };
  }
}
