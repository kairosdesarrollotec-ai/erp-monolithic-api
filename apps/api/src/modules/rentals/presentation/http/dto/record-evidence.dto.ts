import { IsIn, IsInt, IsOptional, IsString, IsUUID, IsUrl, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { EvidenceCaptureDto } from '../../../../../common/http/evidence-capture.dto';
import { RENTAL_EVIDENCE_ZONES } from './request-evidence-upload-session.dto';
import { isLocalDevStorageEnabled } from '../../../../../common/storage/local-dev-storage';

export class RecordEvidenceDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(['PHOTO', 'VIDEO'], { message: 'type must be PHOTO or VIDEO' })
  type!: 'PHOTO' | 'VIDEO';

  @IsIn(RENTAL_EVIDENCE_ZONES, {
    message: `zone must be one of: ${RENTAL_EVIDENCE_ZONES.join(', ')}`,
  })
  zone!: (typeof RENTAL_EVIDENCE_ZONES)[number];

  @IsString()
  @IsUrl({ require_protocol: true, require_tld: !isLocalDevStorageEnabled() })
  objectUrl!: string;

  @IsOptional()
  @IsString()
  videoTag?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  durationSeconds?: number;

  /** Metadatos de captura con cámara (fecha/hora, ubicación, origen). */
  @IsOptional()
  @ValidateNested()
  @Type(() => EvidenceCaptureDto)
  capture?: EvidenceCaptureDto;
}
