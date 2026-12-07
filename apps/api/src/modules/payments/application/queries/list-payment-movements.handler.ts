import { Injectable } from '@nestjs/common';
import { PaymentMovement, PaymentMovementRepositoryPort } from '../ports/payment-movement-repository.port';
import { PaymentAccessService } from '../services/payment-access.service';
import { ListPaymentMovementsQuery } from './list-payment-movements.query';

/**
 * Pagos recibidos (reserva, garantia y alquiler) con medio, nº de operacion, pagador y voucher, para que Finanzas
 * vea lo registrado en cada proceso. Solo lectura, misma politica que la bandeja de garantias (PAYMENT.READ_LIST).
 */
@Injectable()
export class ListPaymentMovementsHandler {
  constructor(
    private readonly access: PaymentAccessService,
    private readonly movements: PaymentMovementRepositoryPort,
  ) {}

  async execute(query: ListPaymentMovementsQuery): Promise<{ data: PaymentMovement[]; total: number }> {
    const { scope } = await this.access.authorize(query, 'READ_LIST');
    return this.movements.list(scope, { source: query.source, limit: query.limit, offset: query.offset });
  }
}
