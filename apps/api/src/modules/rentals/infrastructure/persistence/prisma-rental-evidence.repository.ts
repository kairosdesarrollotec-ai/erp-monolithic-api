import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NON_CHECKLIST_EVIDENCE_ZONES } from '../../domain/alcohol-test-result';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  ChecklistLimitCheckOptions,
  RentalEvidenceCounts,
  RentalEvidenceRecord,
  RentalEvidenceRepositoryPort,
  RecordRentalEvidenceInput,
} from '../../application/ports/rental-evidence-repository.port';
import {
  ChecklistPhotoLimitExceededError,
  EvidenceVideoLimitReachedError,
} from '../../domain/rental-errors';
import { RentalScope } from '../../application/ports/rental-repository.port';
import {
  captureFromColumns,
  captureToColumns,
  EvidenceCaptureColumns,
} from '../../../../common/domain/evidence-capture';

function toRecord(row: {
  id: string;
  rentalId: string;
  type: string;
  zone: string;
  objectUrl: string;
  videoTag?: string | null;
  durationSeconds?: number | null;
  uploadedBy: string;
  uploadedAt: Date;
} & Partial<EvidenceCaptureColumns>): RentalEvidenceRecord {
  return {
    id: row.id,
    rentalId: row.rentalId,
    type: row.type as 'PHOTO' | 'VIDEO',
    zone: row.zone,
    objectUrl: row.objectUrl,
    videoTag: row.videoTag ?? null,
    durationSeconds: row.durationSeconds ?? null,
    uploadedBy: row.uploadedBy,
    uploadedAt: row.uploadedAt,
    capture: captureFromColumns(row),
  };
}

@Injectable()
export class PrismaRentalEvidenceRepository implements RentalEvidenceRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: RecordRentalEvidenceInput,
    tx?: Prisma.TransactionClient,
  ): Promise<RentalEvidenceRecord> {
    const client = tx ?? this.prisma;
    const row = await client.rentalEvidence.create({
      data: {
        organizationId: input.scope.organizationId,
        operatingCompanyId: input.scope.operatingCompanyId,
        rentalId: input.rentalId,
        type: input.type,
        zone: input.zone,
        objectUrl: input.objectUrl,
        videoTag: input.videoTag ?? null,
        durationSeconds: input.durationSeconds ?? null,
        uploadedBy: input.uploadedBy,
        ...captureToColumns(input.capture),
      },
    });
    return toRecord(row);
  }

  async recordWithinChecklistLimits(
    input: RecordRentalEvidenceInput,
    limits: ChecklistLimitCheckOptions,
  ): Promise<RentalEvidenceRecord> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "rentals" WHERE id = ${input.rentalId} FOR UPDATE`;
      const existing = await this.findByObjectUrl(input.rentalId, input.objectUrl, input.scope, tx);
      if (existing) {
        return existing;
      }
      if (limits.enforceLimits) {
        const counts = await this.countByType(input.rentalId, input.scope, tx);
        if (input.type === 'PHOTO' && counts.photos >= limits.maxPhotos) {
          throw new ChecklistPhotoLimitExceededError(limits.maxPhotos, counts.photos);
        }
        if (input.type === 'VIDEO' && counts.videos >= limits.maxVideos) {
          throw new EvidenceVideoLimitReachedError(limits.maxVideos);
        }
      }
      return this.record(input, tx);
    });
  }

  async findByObjectUrl(
    rentalId: string,
    objectUrl: string,
    scope: RentalScope,
    tx?: Prisma.TransactionClient,
  ): Promise<RentalEvidenceRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.rentalEvidence.findFirst({
      where: {
        rentalId,
        objectUrl,
        organizationId: scope.organizationId,
        operatingCompanyId: scope.operatingCompanyId,
      },
      orderBy: { uploadedAt: 'asc' },
    });
    return row ? toRecord(row) : null;
  }

  async countByType(
    rentalId: string,
    scope: RentalScope,
    tx?: Prisma.TransactionClient,
  ): Promise<RentalEvidenceCounts> {
    const client = tx ?? this.prisma;
    const [photos, videos] = await Promise.all([
      client.rentalEvidence.count({
        where: {
          rentalId,
          organizationId: scope.organizationId,
          operatingCompanyId: scope.operatingCompanyId,
          type: 'PHOTO',
          // Evidencias de paso 2 (alcolímetro, MTC) y paso 3 (BIOMETRIC_SHEET, RENIEC_RECORD) no cuentan para las 35 fotos del checklist.
          zone: { notIn: Array.from(NON_CHECKLIST_EVIDENCE_ZONES) },
        },
      }),
      client.rentalEvidence.count({
        where: {
          rentalId,
          organizationId: scope.organizationId,
          operatingCompanyId: scope.operatingCompanyId,
          type: 'VIDEO',
          // Punto 8 / T1: evidencias ajenas al checklist de entrega (paso 2 y paso 3) no consumen el tope de 3 videos.
          zone: { notIn: Array.from(NON_CHECKLIST_EVIDENCE_ZONES) },
        },
      }),
    ]);
    return { photos, videos };
  }

  async delete(rentalId: string, evidenceId: string, scope: RentalScope, tx?: Prisma.TransactionClient): Promise<boolean> {
    const client = tx ?? this.prisma;
    const result = await client.rentalEvidence.deleteMany({
      where: {
        id: evidenceId,
        rentalId,
        organizationId: scope.organizationId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });
    return result.count > 0;
  }

  async list(rentalId: string, scope: RentalScope): Promise<RentalEvidenceRecord[]> {
    const rows = await this.prisma.rentalEvidence.findMany({
      where: {
        rentalId,
        organizationId: scope.organizationId,
        operatingCompanyId: scope.operatingCompanyId,
      },
      orderBy: { uploadedAt: 'asc' },
    });
    return rows.map(toRecord);
  }
}
