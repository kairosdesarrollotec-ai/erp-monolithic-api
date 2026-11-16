import { IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { HR_AREA_PERMANENT_FUNCTIONS_MAX_LENGTH } from '../../../domain/hr-area-rules';

/** REQ-VR-14: Edición de funciones permanentes de un área del catálogo (PATCH /hr-areas/{code}/functions). */
export class UpdateHrAreaFunctionsDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(HR_AREA_PERMANENT_FUNCTIONS_MAX_LENGTH, {
    message: 'Las funciones permanentes del área no pueden superar los 2000 caracteres.',
  })
  permanentFunctions?: string | null;
}
