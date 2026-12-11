import { IsIn, IsOptional, IsString, IsUUID, MinLength, ValidateIf } from 'class-validator';
import { RESERVATION_CANCEL_REASONS, ReservationCancelReason } from '../../../domain/reservation-cancel-reason';

export class CancelReservationDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(RESERVATION_CANCEL_REASONS)
  reason!: ReservationCancelReason;

  /** CR-06: motivo escrito obligatorio para CUSTOMER_REQUESTED_CHANGE (min. 5 caracteres); opcional para NO_SHOW. */
  @ValidateIf((o: CancelReservationDto) => o.reason !== 'NO_SHOW' || (o.note != null && o.note.trim().length > 0))
  @IsString()
  @MinLength(5)
  @IsOptional()
  note?: string;
}
