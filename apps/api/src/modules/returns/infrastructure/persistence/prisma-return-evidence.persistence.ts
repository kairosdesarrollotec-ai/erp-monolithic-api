import { CHECKLIST_EXCLUDED_ZONES } from '../../../../common/domain/checklist-evidence';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  AddEvidenceInput,
  ReturnEvidenceCounts,
  ReturnEvidenceRecord,
  ReturnScope,
} from '../../application/ports/return-repository.port';
import {
  ReturnChecklistPhotoLimitExceededError,
  ReturnVideoLimitReachedError,
} from '../../domain/return-errors';
import { toReturnEvidenceRecord } from './return-persistence.mapper';
import { captureToColumns } from '../../../../common/domain/evidence-capture';

function evidenceScopeWhere(returnId: string, scope: ReturnScope): Prisma.ReturnEvidenceWhereInput {
  return {
    returnId,
    organizationId: scope.organizationId,
    operatingCompanyId: scope.operatingCompanyId,
  };
}

/** Persistencia de la subentidad ReturnEvidence (TR-08 / BR-DEV-009). */
@Injectable()
export class PrismaReturnEvidencePersistence {
  constructor(private readonly prisma: PrismaService) {}

  async add(input: AddEvidenceInput, tx?: Prisma.TransactionClient): Promise<ReturnEvidenceRecord> {
    const client = tx ?? this.prisma;
    const row = await client.returnEvidence.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        returnId: input.returnId,
        type: input.type,
        zone: input.zone,
        objectUrl: input.objectUrl,
        durationSeconds: input.durationSeconds ?? null,
        uploadedBy: input.uploadedBy,
        ...captureToColumns(input.capture),
      },
    });
    return toReturnEvidenceRecord(row);
  }

  async addWithinChecklistLimits(
    input: AddEvidenceInput,
    scope: ReturnScope,
    limits: { maxPhotos: number; maxVideos: number; enforceLimits: boolean },
  ): Promise<ReturnEvidenceRecord> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "returns" WHERE id = ${input.returnId} FOR UPDATE`;
      const existing = await this.findByObjectUrl(input.returnId, input.objectUrl, scope, tx);
      if (existing) {
        return existing;
      }
      if (limits.enforceLimits) {
        const counts = await this.countByType(input.returnId, scope, tx);
        if (input.type === 'PHOTO' && counts.photos >= limits.maxPhotos) {
          throw new ReturnChecklistPhotoLimitExceededError(limits.maxPhotos, counts.photos);
        }
        if (input.type === 'VIDEO' && counts.videos >= limits.maxVideos) {
          throw new ReturnVideoLimitReachedError(limits.maxVideos);
        }
      }
      return this.add(input, tx);
    });
  }

  async findByObjectUrl(
    returnId: string,
    objectUrl: string,
    scope: ReturnScope,
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnEvidenceRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.returnEvidence.findFirst({
      where: { ...evidenceScopeWhere(returnId, scope), objectUrl },
      orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
    });
    return row ? toReturnEvidenceRecord(row) : null;
  }

  async list(returnId: string, scope: ReturnScope): Promise<ReturnEvidenceRecord[]> {
    const rows = await this.prisma.returnEvidence.findMany({
      where: evidenceScopeWhere(returnId, scope),
      orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toReturnEvidenceRecord);
  }

  async delete(returnId: string, evidenceId: string, scope: ReturnScope, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const result = await client.returnEvidence.deleteMany({
      where: { ...evidenceScopeWhere(returnId, scope), id: evidenceId },
    });
    return result.count > 0;
  }

  async countByType(
    returnId: string,
    scope: ReturnScope,
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnEvidenceCounts> {
    const client = tx ?? this.prisma;
    const excluded = Array.from(CHECKLIST_EXCLUDED_ZONES);
    const [photos, videos] = await Promise.all([
      // API-1 / A1: zonas fuera del checklist (ALCOHOL_TEST, MTC, BIOMETRIC_SHEET, RENIEC_RECORD, FUEL_LEVEL, ODOMETER) no cuentan en el tope de 35 fotos ni 3 videos.
      client.returnEvidence.count({
        where: { ...evidenceScopeWhere(returnId, scope), type: 'PHOTO', zone: { notIn: excluded } },
      }),
      client.returnEvidence.count({
        where: { ...evidenceScopeWhere(returnId, scope), type: 'VIDEO', zone: { notIn: excluded } },
      }),
    ]);
    return { photos, videos };
  }
}
