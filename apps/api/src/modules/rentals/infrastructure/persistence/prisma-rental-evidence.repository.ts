import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { STEP2_EVIDENCE_ZONES } from '../../domain/alcohol-test-result';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  RentalEvidenceCounts,
  RentalEvidenceRecord,
  RentalEvidenceRepositoryPort,
  RecordRentalEvidenceInput,
} from '../../application/ports/rental-evidence-repository.port';
import { RentalScope } from '../../application/ports/rental-repository.port';

function toRecord(row: {
  id: string;
  rentalId: string;
  type: string;
  zone: string;
  objectUrl: string;
  videoTag?: string | null;
  uploadedBy: string;
  uploadedAt: Date;
}): RentalEvidenceRecord {
  return {
    id: row.id,
    rentalId: row.rentalId,
    type: row.type as 'PHOTO' | 'VIDEO',
    zone: row.zone,
    objectUrl: row.objectUrl,
    videoTag: row.videoTag ?? null,
    uploadedBy: row.uploadedBy,
    uploadedAt: row.uploadedAt,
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
        uploadedBy: input.uploadedBy,
      },
    });
    return toRecord(row);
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
          // Evidencias de paso 2 (alcolímetro y MTC) no cuentan para las 35 fotos del checklist.
          zone: { notIn: Array.from(STEP2_EVIDENCE_ZONES) },
        },
      }),
      client.rentalEvidence.count({
        where: {
          rentalId,
          organizationId: scope.organizationId,
          operatingCompanyId: scope.operatingCompanyId,
          type: 'VIDEO',
          // Punto 8: videos de paso 2 (alcoholímetro) no consumen el tope de 3 videos de carrocería/interior.
          zone: { notIn: Array.from(STEP2_EVIDENCE_ZONES) },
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
