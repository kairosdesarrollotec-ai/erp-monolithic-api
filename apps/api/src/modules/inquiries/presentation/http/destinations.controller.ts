import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { ListDestinationsHandler, type ListDestinationsResult } from '../../application/queries/list-destinations.handler';
import { ListDestinationsQueryDto } from './dto/list-destinations-query.dto';

/** #38 (15-dic-2026): Catálogo de destinos de Ayacucho (lectura con permiso `INQUIRY.READ`). */
@Controller('destinations')
@UseGuards(FirebaseAuthGuard)
export class DestinationsController {
  constructor(private readonly listDestinations: ListDestinationsHandler) {}

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListDestinationsQueryDto,
  ): Promise<ListDestinationsResult> {
    return this.listDestinations.execute({
      firebaseUid: req.firebaseUid!,
      companyId: query.companyId,
      branchId: query.branchId,
      province: query.province,
      search: query.search,
    });
  }
}
