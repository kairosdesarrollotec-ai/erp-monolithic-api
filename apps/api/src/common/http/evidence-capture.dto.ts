import { IsDate, IsIn, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { EVIDENCE_CAPTURE_SOURCES, EvidenceCaptureSource } from '../domain/evidence-capture';

/** Metadatos de captura de la cámara (opcionales). Ver `common/domain/evidence-capture.ts`. */
export class EvidenceCaptureDto {
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  capturedAt?: Date;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100000)
  accuracyMeters?: number;

  @IsOptional()
  @IsIn(EVIDENCE_CAPTURE_SOURCES)
  source?: EvidenceCaptureSource;
}
