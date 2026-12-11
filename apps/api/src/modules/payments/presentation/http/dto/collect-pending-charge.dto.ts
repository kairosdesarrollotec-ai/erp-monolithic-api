import { IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import {
  PENDING_CHARGE_PAYMENT_METHODS,
  type PendingChargePaymentMethod,
} from '../../../domain/pending-charge-rules';

export class CollectPendingChargeDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  branchId!: string;

  @IsIn(PENDING_CHARGE_PAYMENT_METHODS, {
    message: 'Selecciona un medio de pago válido (EFECTIVO, TRANSFERENCIA, YAPE, PLIN, TARJETA o DEPOSITO).',
  })
  method!: PendingChargePaymentMethod;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'El monto a cobrar debe ser mayor a cero.' })
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  operationNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  payerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  payerDocumentNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  voucherDocumentId?: string;
}
