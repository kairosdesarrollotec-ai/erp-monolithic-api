import { IsIn, IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import { INQUIRY_CHANNELS, InquiryChannel } from '../../../domain/inquiry-channel';

/**
 * Hallazgo MEDIO de revalidacion PR#7: `limit` se valida aqui como entero
 * positivo y el maximo (100, INQUIRY_LIST_MAX_LIMIT) en
 * ListInquiriesHandler - mismo valor que declara OpenAPI. El cursor es el
 * par (cursorCreatedAt, cursorId) de la ultima fila de la pagina anterior
 * (keyset real, ver PrismaInquiryRepository.list).
 *
 * Hallazgo critico "bandeja rota": `branchId` ahora es su propio
 * parametro obligatorio (antes el controller reutilizaba companyId
 * tambien como branchId, vaciando siempre la bandeja).
 *
 * Hallazgo medio "sin paginacion": limit/cursor* agregados, mismo
 * criterio que `reservations` (el ValidationPipe global no tiene
 * `transform: true`, ver main.ts - `limit` se valida como string
 * numerico y se convierte en el controller).
 */
export class ListInquiriesQueryDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() createdBy?: string;

  @IsOptional()
  @IsIn(INQUIRY_CHANNELS)
  channel?: InquiryChannel;

  @IsOptional()
  @IsIn(['SOLO_PRECIO', 'REGISTRADA', 'COTIZADA', 'CONVERTIDA', 'CERRADA_SIN_CONVERSION', 'CANCELADA'])
  status?: 'SOLO_PRECIO' | 'REGISTRADA' | 'COTIZADA' | 'CONVERTIDA' | 'CERRADA_SIN_CONVERSION' | 'CANCELADA';

  @IsOptional() @IsISO8601() createdFrom?: string;
  @IsOptional() @IsISO8601() createdTo?: string;

  @IsOptional()
  @Matches(/^[1-9]\d*$/, { message: 'limit debe ser un entero positivo.' })
  limit?: string;

  @IsOptional() @IsISO8601() cursorCreatedAt?: string;
  @IsOptional() @IsUUID() cursorId?: string;
}
