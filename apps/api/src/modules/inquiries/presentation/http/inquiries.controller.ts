import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { parseVersionIfMatch } from '../../../../common/http/etag';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import { RegisterInquiryHandler } from '../../application/commands/register-inquiry.handler';
import { RegisterInquiryCommand } from '../../application/commands/register-inquiry.command';
import { UpdateInquiryHandler } from '../../application/commands/update-inquiry.handler';
import { UpdateInquiryCommand } from '../../application/commands/update-inquiry.command';
import { CreateQuickInquiryHandler } from '../../application/commands/create-quick-inquiry.handler';
import { CreateQuickInquiryCommand } from '../../application/commands/create-quick-inquiry.command';
import { CompleteQuickInquiryHandler } from '../../application/commands/complete-quick-inquiry.handler';
import { CompleteQuickInquiryCommand } from '../../application/commands/complete-quick-inquiry.command';
import { QuoteHandler } from '../../application/commands/quote.handler';
import { QuoteCommand } from '../../application/commands/quote.command';
import { CloseInquiryHandler } from '../../application/commands/close-inquiry.handler';
import { CloseInquiryCommand } from '../../application/commands/close-inquiry.command';
import { ConvertToReservationHandler } from '../../application/commands/convert-to-reservation.handler';
import { ConvertToReservationCommand } from '../../application/commands/convert-to-reservation.command';
import { ConvertToRentalHandler } from '../../application/commands/convert-to-rental.handler';
import { ConvertToRentalCommand } from '../../application/commands/convert-to-rental.command';
import { GetInquiryHandler } from '../../application/queries/get-inquiry.handler';
import { GetInquiryQuery } from '../../application/queries/get-inquiry.query';
import { ListInquiriesHandler } from '../../application/queries/list-inquiries.handler';
import { ListInquiriesQuery } from '../../application/queries/list-inquiries.query';
import { INQUIRY_LIST_DEFAULT_LIMIT } from '../../domain/inquiry-pagination';
import { RegisterInquiryDto } from './dto/register-inquiry.dto';
import { UpdateInquiryDto } from './dto/update-inquiry.dto';
import { CreateQuickInquiryDto } from './dto/create-quick-inquiry.dto';
import { CompleteQuickInquiryDto } from './dto/complete-quick-inquiry.dto';
import { QuoteDto } from './dto/quote.dto';
import { CloseInquiryDto } from './dto/close-inquiry.dto';
import { ConvertToReservationDto } from './dto/convert-to-reservation.dto';
import { ConvertToRentalDto } from './dto/convert-to-rental.dto';
import { ListInquiriesQueryDto } from './dto/list-inquiries-query.dto';
import { GetInquiryQueryDto } from './dto/get-inquiry-query.dto';
import { InquiryResponse, InquirySummaryResponse } from './dto/inquiry.response';
import { ConvertToReservationResponse } from './dto/convert-to-reservation.response';
import { ConvertToRentalResponse } from './dto/convert-to-rental.response';
import { toInquiryResponse, toInquirySummaryResponse } from './inquiry.mapper';
import { toReservationResponse } from '../../../reservations/presentation/http/reservation.mapper';
import { toRentalResponse } from '../../../rentals/presentation/http/rental.mapper';
import { parseBusinessInstant } from '../../../../common/time/lima-time';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { GetEntityTimelineHandler } from '../../../audit/application/queries/get-entity-timeline.handler';
import { EntityTimelineQueryDto } from '../../../audit/presentation/http/dto/entity-timeline-query.dto';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';

/** travelStartDate es una fecha calendario (@db.Date): se guarda como medianoche UTC del mismo dia. */
function toUtcDate(dateOnly: string | undefined): Date | undefined {
  return dateOnly ? new Date(`${dateOnly}T00:00:00.000Z`) : undefined;
}

/** Variante para PATCH: null explícito limpia el campo; undefined lo deja sin cambios. */
function toNullableUtcDate(dateOnly: string | null | undefined): Date | null | undefined {
  if (dateOnly === undefined) return undefined;
  if (dateOnly === null) return null;
  return new Date(`${dateOnly}T00:00:00.000Z`);
}

/**
 * TDD-CON-001.md seccion 11 - contrato HTTP de Consulta (HU-26), definido en
 * packages/contracts/openapi/inquiries.yaml. No expone `PATCH status`.
 *
 * Revalidacion PR#7 (d7a6124):
 * - ALTO "idempotencia": `IdempotencyInterceptor` (reserva atomica de la
 *   clave, ver common/http) en los 4 comandos - register, quote, close
 *   (TDD-CON-001.md 15) y convert-to-reservation (crea una Reserva: un
 *   reintento nunca debe crear una segunda).
 * - MEDIO "validacion HTTP": ParseUUIDPipe en `:id` y DTO con @IsUUID()
 *   para companyId/branchId del detalle; `limit` maximo 100 en el handler.
 */
@Controller('inquiries')
@UseGuards(FirebaseAuthGuard)
export class InquiriesController {
  constructor(
    private readonly registerInquiry: RegisterInquiryHandler,
    private readonly createQuickInquiry: CreateQuickInquiryHandler,
    private readonly completeQuickInquiry: CompleteQuickInquiryHandler,
    private readonly quote: QuoteHandler,
    private readonly closeInquiry: CloseInquiryHandler,
    private readonly convertToReservation: ConvertToReservationHandler,
    private readonly convertToRental: ConvertToRentalHandler,
    private readonly getInquiry: GetInquiryHandler,
    private readonly listInquiries: ListInquiriesHandler,
    private readonly updateInquiry: UpdateInquiryHandler,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly workContextAuth: WorkContextAuthorizationService,
    private readonly timelineHandler: GetEntityTimelineHandler,
    @Optional() private readonly actorNameResolver?: UserActorNameResolverService,
  ) {}

  @Post('quick')
  @UseInterceptors(IdempotencyInterceptor)
  async quickRegister(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateQuickInquiryDto,
  ): Promise<InquiryResponse> {
    const created = await this.createQuickInquiry.execute(
      new CreateQuickInquiryCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        dto.channel,
        dto.contactPhone,
        dto.inquiryDetails,
        dto.contactName,
        dto.inquiryDate ? new Date(dto.inquiryDate) : undefined,
      ),
    );
    return toInquiryResponse(created);
  }

  @Post(':id/commands/complete-quick')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async completeQuickCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteQuickInquiryDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<InquiryResponse> {
    const completed = await this.completeQuickInquiry.execute(
      new CompleteQuickInquiryCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        id,
        parseVersionIfMatch(ifMatch),
        {
          destination: dto.destination,
          destinationId: dto.destinationId,
          estimatedDays: dto.estimatedDays,
          touristUse: dto.touristUse,
          travelStartDate: toUtcDate(dto.travelStartDate),
          partySize: dto.partySize,
          isDirtRoad: dto.isDirtRoad,
          requestedTransmission: dto.requestedTransmission,
        },
        dto.customerId,
        dto.prospect
          ? {
              fullName: dto.prospect.fullName,
              documentType: dto.prospect.documentType,
              documentNumber: dto.prospect.documentNumber,
              nationality: dto.prospect.nationality,
              countryEntryDate: toUtcDate(dto.prospect.countryEntryDate),
            }
          : undefined,
      ),
    );
    return toInquiryResponse(completed);
  }

  @Post()
  @UseInterceptors(IdempotencyInterceptor)
  async register(@Req() req: AuthenticatedRequest, @Body() dto: RegisterInquiryDto): Promise<InquiryResponse> {
    const created = await this.registerInquiry.execute(
      new RegisterInquiryCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        dto.channel,
        dto.touristUse,
        {
          destination: dto.destination,
          destinationId: dto.destinationId,
          estimatedDays: dto.estimatedDays,
          travelStartDate: toUtcDate(dto.travelStartDate),
          partySize: dto.partySize,
          isDirtRoad: dto.isDirtRoad,
          requestedTransmission: dto.requestedTransmission,
        },
        dto.customerId,
        dto.prospect
          ? {
              fullName: dto.prospect.fullName,
              documentType: dto.prospect.documentType,
              documentNumber: dto.prospect.documentNumber,
              nationality: dto.prospect.nationality,
              countryEntryDate: toUtcDate(dto.prospect.countryEntryDate),
            }
          : undefined,
      ),
    );
    return toInquiryResponse(created);
  }

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListInquiriesQueryDto,
  ): Promise<InquirySummaryResponse[]> {
    let cursor: { createdAt: Date; id: string } | undefined;
    if (query.cursorCreatedAt || query.cursorId) {
      if (!query.cursorCreatedAt || !query.cursorId) {
        throw new BadRequestException('cursorCreatedAt y cursorId deben enviarse juntos para paginar.');
      }
      cursor = { createdAt: new Date(query.cursorCreatedAt), id: query.cursorId };
    }

    const ctx = await this.workContextAuth.authorize({
      firebaseUid: req.firebaseUid!,
      companyId: query.companyId,
      branchId: query.branchId,
    });
    const scope = { companyId: query.companyId, branchId: query.branchId };
    if (query.createdBy) {
      await this.matrixAuth.assertAllowed(ctx.organizationId, ctx.roleId, 'AUDIT', 'VIEW_ACTORS', scope);
    }
    const canViewActors = await this.matrixAuth.isAllowed(ctx.organizationId, ctx.roleId, 'AUDIT', 'VIEW_ACTORS', scope);

    const results = await this.listInquiries.execute(
      new ListInquiriesQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.status,
        query.channel,
        query.customerId,
        query.createdFrom ? parseBusinessInstant(query.createdFrom) : undefined,
        query.createdTo ? parseBusinessInstant(query.createdTo) : undefined,
        query.limit ? Number(query.limit) : INQUIRY_LIST_DEFAULT_LIMIT,
        cursor,
        query.createdBy,
      ),
    );
    const creatorUids = canViewActors
      ? results.map((r) => r.createdBy).filter((uid): uid is string => Boolean(uid))
      : [];
    const actorsMap =
      canViewActors && this.actorNameResolver && creatorUids.length > 0
        ? await this.actorNameResolver.resolveActors(creatorUids, query.companyId)
        : undefined;
    return results.map((r) => toInquirySummaryResponse(r, { canViewActors, actorsMap }));
  }

  @Get(':id')
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetInquiryQueryDto,
  ): Promise<InquiryResponse> {
    const ctx = await this.workContextAuth.authorize({
      firebaseUid: req.firebaseUid!,
      companyId: query.companyId,
      branchId: query.branchId,
    });
    const canViewActors = await this.matrixAuth.isAllowed(ctx.organizationId, ctx.roleId, 'AUDIT', 'VIEW_ACTORS', { companyId: query.companyId, branchId: query.branchId });
    const inquiry = await this.getInquiry.execute(new GetInquiryQuery(id, req.firebaseUid!, query.companyId, query.branchId));
    const actorsMap =
      canViewActors && this.actorNameResolver && inquiry.createdBy
        ? await this.actorNameResolver.resolveActors([inquiry.createdBy], query.companyId)
        : undefined;
    return toInquiryResponse(inquiry, { canViewActors, actorsMap });
  }

  @Get(':id/timeline')
  async getTimeline(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: EntityTimelineQueryDto,
  ) {
    const companyId = query.companyId;
    const branchId = query.branchId;
    if (!companyId || !branchId) {
      throw new BadRequestException('companyId y branchId son requeridos para consultar la línea de tiempo.');
    }
    const ctx = await this.workContextAuth.authorize({
      firebaseUid: req.firebaseUid!,
      companyId,
      branchId,
    });
    return this.timelineHandler.execute({
      organizationId: ctx.organizationId,
      companyId: ctx.companyId,
      branchId: ctx.branchId,
      firebaseUid: req.firebaseUid!,
      roleId: ctx.roleId,
      entityType: 'inquiry',
      entityId: id,
      limit: query.limit,
      offset: query.offset,
    });
  }

  @Patch(':id')
  @UseInterceptors(IdempotencyInterceptor)
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInquiryDto,
    @Headers('if-match') ifMatch?: string,
  ): Promise<InquiryResponse> {
    const updated = await this.updateInquiry.execute(
      new UpdateInquiryCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        ifMatch ? parseVersionIfMatch(ifMatch) : undefined,
        {
          destination: dto.destination,
          destinationId: dto.destinationId,
          estimatedDays: dto.estimatedDays,
          touristUse: dto.touristUse,
          travelStartDate: toNullableUtcDate(dto.travelStartDate),
          partySize: dto.partySize,
          isDirtRoad: dto.isDirtRoad,
          requestedTransmission: dto.requestedTransmission,
        },
        dto.channel,
        dto.customerId,
        dto.contactName,
        dto.contactPhone,
        dto.inquiryDetails,
      ),
    );
    return toInquiryResponse(updated);
  }

  @Post(':id/commands/quote')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async quoteCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: QuoteDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<InquiryResponse> {
    const updated = await this.quote.execute(
      new QuoteCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.vehicleId,
        dto.destination,
        dto.estimatedDays,
        dto.plan,
      ),
    );
    return toInquiryResponse(updated);
  }

  @Post(':id/commands/close')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async closeCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseInquiryDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<InquiryResponse> {
    const closed = await this.closeInquiry.execute(
      new CloseInquiryCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.reason,
        dto.note,
      ),
    );
    return toInquiryResponse(closed);
  }

  @Post(':id/commands/convert-to-reservation')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async convertToReservationCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertToReservationDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<ConvertToReservationResponse> {
    const result = await this.convertToReservation.execute(
      new ConvertToReservationCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.channelMode,
        parseBusinessInstant(dto.startAt),
        dto.canComeToOffice,
        dto.customerLocation,
      ),
    );
    return {
      inquiry: toInquiryResponse(result.inquiry),
      reservation: toReservationResponse(result.reservation),
    };
  }

  @Post(':id/commands/convert-to-rental')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async convertToRentalCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertToRentalDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<ConvertToRentalResponse> {
    const result = await this.convertToRental.execute(
      new ConvertToRentalCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.planCode,
      ),
    );
    return {
      inquiry: toInquiryResponse(result.inquiry),
      rental: toRentalResponse(result.rental),
    };
  }
}
