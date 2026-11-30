import { IsInt, IsNotEmpty, IsString, IsUUID, MinLength } from 'class-validator';

export class ReopenContractingDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsInt()
  expectedVersion!: number;

  /** Motivo obligatorio de la reapertura autorizada por Gerencia (mínimo 5 caracteres). */
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  reason!: string;
}
