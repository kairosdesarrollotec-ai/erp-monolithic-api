import { Injectable } from '@nestjs/common';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { ReturnAccessService } from '../services/return-access.service';
import { DepositReviewService } from '../services/deposit-review.service';
import type { DepositReviewResponse } from '../../presentation/http/dto/deposit-review.response';
import { GetDepositReviewQuery } from './get-deposit-review.query';

/** GET /returns/{id}/deposit-review - estado de la revisión previa de garantía (BR-DEV-GAR-003 / 007). Permiso RETURN.READ. */
@Injectable()
export class GetDepositReviewHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly review: DepositReviewService,
    private readonly clock: ClockPort,
  ) {}

  async execute(query: GetDepositReviewQuery): Promise<DepositReviewResponse> {
    const { scope } = await this.access.authorize(query, 'READ');
    const computed = await this.review.compute({ returnId: query.id, scope, now: this.clock.now() });
    return computed.response;
  }
}
