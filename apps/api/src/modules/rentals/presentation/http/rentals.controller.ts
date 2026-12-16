import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  AuthenticatedRequest,
  FirebaseAuthGuard,
} from '../../../users/infrastructure/auth/firebase-auth.guard';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { GetEntityTimelineHandler } from '../../../audit/application/queries/get-entity-timeline.handler';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
import { EntityTimelineQueryDto } from '../../../audit/presentation/http/dto/entity-timeline-query.dto';
import { parseVersionIfMatch } from '../../../../common/http/etag';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import { RentalRepositoryPort } from '../../application/ports/rental-repository.port';
import { CreateRentalHandler } from '../../application/commands/create-rental.handler';
import { CreateRentalCommand } from '../../application/commands/create-rental.command';
import { CreateRentalFromReservationHandler } from '../../application/commands/create-rental-from-reservation.handler';
import { CreateRentalFromReservationCommand } from '../../application/commands/create-rental-from-reservation.command';
import { ValidateDocumentsHandler } from '../../application/commands/validate-documents.handler';
import { ValidateDocumentsCommand } from '../../application/commands/validate-documents.command';
import { RegisterAlcoholTestHandler } from '../../application/commands/register-alcohol-test.handler';
import { RegisterAlcoholTestCommand } from '../../application/commands/register-alcohol-test.command';
import { EvaluateNotaryHandler } from '../../application/commands/evaluate-notary.handler';
import { EvaluateNotaryCommand } from '../../application/commands/evaluate-notary.command';
import { RegisterAuthorizedDriverHandler } from '../../application/commands/register-authorized-driver.handler';
import { RegisterAuthorizedDriverCommand } from '../../application/commands/register-authorized-driver.command';
import { RegisterAuthorizedDriverDto } from './dto/register-authorized-driver.dto';
import { RegisterCompanionHandler } from '../../application/commands/register-companion.handler';
import { RegisterCompanionCommand } from '../../application/commands/register-companion.command';
import { RegisterCompanionDto } from './dto/register-companion.dto';
import { SetCompanyDriverDailyRateHandler } from '../../application/commands/set-company-driver-daily-rate.handler';
import { SetCompanyDriverDailyRateCommand } from '../../application/commands/set-company-driver-daily-rate.command';
import { SetCompanyDriverDailyRateDto } from './dto/set-company-driver-daily-rate.dto';
import { ApproveNotaryExceptionHandler } from '../../application/commands/approve-notary-exception.handler';
import { ApproveNotaryExceptionCommand } from '../../application/commands/approve-notary-exception.command';
import { FormalizeContractHandler } from '../../application/commands/formalize-contract.handler';
import { FormalizeContractCommand } from '../../application/commands/formalize-contract.command';
import { PrintRentalContractHandler } from '../../application/commands/print-rental-contract.handler';
import { PrintRentalContractCommand } from '../../application/commands/print-rental-contract.command';
import { VoidContractNumberHandler } from '../../application/commands/void-contract-number.handler';
import { VoidContractNumberCommand } from '../../application/commands/void-contract-number.command';
import { ReopenContractingHandler } from '../../application/commands/reopen-contracting.handler';
import { ReopenContractingCommand } from '../../application/commands/reopen-contracting.command';
import { ListBranchContractSequencesHandler } from '../../application/queries/list-branch-contract-sequences.handler';
import { ListBranchContractSequencesQuery } from '../../application/queries/list-branch-contract-sequences.query';
import { PrintRentalContractDto } from './dto/print-contract.dto';
import { VoidContractDto } from './dto/void-contract.dto';
import { ReopenContractingDto } from './dto/reopen-contracting.dto';
import { CompleteDeliveryHandler } from '../../application/commands/complete-delivery.handler';
import { CompleteDeliveryCommand } from '../../application/commands/complete-delivery.command';
import { CancelRentalHandler } from '../../application/commands/cancel-rental.handler';
import { CancelRentalCommand } from '../../application/commands/cancel-rental.command';
import { CancelRentalDto } from './dto/cancel-rental.dto';
import { GetRentalHandler } from '../../application/queries/get-rental.handler';
import { GetRentalQuery } from '../../application/queries/get-rental.query';
import { GetRentalFileHandler } from '../../application/queries/get-rental-file.handler';
import { GetRentalFileQuery } from '../../application/queries/get-rental-file.query';
import { GetRentalFileQueryDto } from './dto/get-rental-file-query.dto';
import { RentalFileResponse } from './dto/rental-file.response';
import { GetContractTemplateHandler } from '../../application/queries/get-contract-template.handler';
import { GetContractTemplateQuery } from '../../application/queries/get-contract-template.query';
import { GetRentalContractDocumentHandler } from '../../application/queries/get-rental-contract-document.handler';
import { GetRentalContractDocumentQuery } from '../../application/queries/get-rental-contract-document.query';
import { ListRentalsHandler } from '../../application/queries/list-rentals.handler';
import { ListRentalsQuery } from '../../application/queries/list-rentals.query';
import { CreateRentalDto } from './dto/create-rental.dto';
import { CreateRentalFromReservationDto } from './dto/create-rental-from-reservation.dto';
import { ValidateDocumentsDto } from './dto/validate-documents.dto';
import { RegisterAlcoholTestDto } from './dto/register-alcohol-test.dto';
import { EvaluateNotaryDto } from './dto/evaluate-notary.dto';
import { ApproveNotaryExceptionDto } from './dto/approve-notary-exception.dto';
import { FormalizeContractDto } from './dto/formalize-contract.dto';
import { CompleteDeliveryDto } from './dto/complete-delivery.dto';
import { ListRentalsQueryDto } from './dto/list-rentals-query.dto';
import { GetRentalQueryDto } from './dto/get-rental-query.dto';
import { GetContractTemplateQueryDto } from './dto/get-contract-template-query.dto';
import { ContractTemplateSelectionResponse } from './dto/contract-template-selection.response';
import { requiredDocumentsFor, resolveNationality } from '../../domain/required-documents';
import { RentalResponse, type RequiredDocumentResponse } from './dto/rental.response';
import { toRentalResponse } from './rental.mapper';
import { RENTAL_LIST_MAX_LIMIT } from '../../domain/rental-pagination';
import { resolveWithCompanyDriver } from '../../domain/contract-variant';
import { parseBusinessInstant } from '../../../../common/time/lima-time';
import { RequestRentalAirportServiceHandler } from '../../application/commands/request-airport-service.handler';
import { RequestRentalAirportServiceCommand } from '../../application/commands/request-airport-service.command';
import { GetRentalAirportServiceHandler } from '../../application/queries/get-rental-airport-service.handler';
import { GetRentalAirportServiceQuery } from '../../application/queries/get-rental-airport-service.query';
import { RequestAirportServiceDto } from '../../../reservations/presentation/http/dto/request-airport-service.dto';
import { AirportServiceResponse } from '../../../reservations/presentation/http/dto/reservation.response';
import { NotaryScheduleService, PublicNotaryScheduleResponse } from '../../application/services/notary-schedule.service';

@Controller('rentals')
@UseGuards(FirebaseAuthGuard)
export class RentalsController {
  constructor(
    private readonly createRental: CreateRentalHandler,
    private readonly createRentalFromReservation: CreateRentalFromReservationHandler,
    private readonly validateDocuments: ValidateDocumentsHandler,
    private readonly registerAlcoholTest: RegisterAlcoholTestHandler,
    private readonly evaluateNotary: EvaluateNotaryHandler,
    private readonly approveNotaryException: ApproveNotaryExceptionHandler,
    private readonly registerAuthorizedDriver: RegisterAuthorizedDriverHandler,
    private readonly registerCompanion: RegisterCompanionHandler,
    private readonly setCompanyDriverDailyRate: SetCompanyDriverDailyRateHandler,
    private readonly formalizeContract: FormalizeContractHandler,
    private readonly completeDelivery: CompleteDeliveryHandler,
    private readonly cancelRental: CancelRentalHandler,
    private readonly getRental: GetRentalHandler,
    private readonly getRentalFile: GetRentalFileHandler,
    private readonly listRentals: ListRentalsHandler,
    private readonly getContractTemplate: GetContractTemplateHandler,
    private readonly getRentalContractDocumentHandler: GetRentalContractDocumentHandler,
    private readonly requestAirportService: RequestRentalAirportServiceHandler,
    private readonly getAirportService: GetRentalAirportServiceHandler,
    private readonly printRentalContract: PrintRentalContractHandler,
    private readonly voidContractNumberHandler: VoidContractNumberHandler,
    private readonly reopenContractingHandler: ReopenContractingHandler,
    private readonly listBranchContractSequencesHandler: ListBranchContractSequencesHandler,
    private readonly rentals: RentalRepositoryPort,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly workContextAuth: WorkContextAuthorizationService,
    private readonly timelineHandler: GetEntityTimelineHandler,
    @Optional() private readonly actorNameResolver?: UserActorNameResolverService,
    @Optional() private readonly notaryScheduleService?: NotaryScheduleService,
  ) {}

  /** Bloque F2/F4: horario de notaría vigente y evaluación en tiempo real para la fecha/hora consultada. */
  @Get('notary-schedule')
  async getNotarySchedule(
    @Query('at') at?: string,
  ): Promise<PublicNotaryScheduleResponse> {
    const parsedAt = at ? new Date(at) : new Date();
    const effectiveAt = Number.isNaN(parsedAt.getTime()) ? new Date() : parsedAt;
    if (this.notaryScheduleService) {
      return this.notaryScheduleService.getPublicSchedule(effectiveAt);
    }
    const { NotarySchedule } = await import('../../domain/notary-schedule');
    const schedule = NotarySchedule.createDefault();
    const ev = schedule.evaluate(effectiveAt);
    return {
      notaryName: schedule.notaryName,
      timezone: schedule.timezone,
      summary: ev.scheduleSummary,
      windows: schedule.windows.map((w) => ({
        dayOfWeek: w.dayOfWeek,
        startTime: w.startTime,
        endTime: w.endTime,
      })),
      evaluation: {
        evaluatedAt: ev.evaluatedAt.toISOString(),
        isOpen: ev.isOpen,
        reasonCode: ev.reasonCode,
        closedReason: ev.closedReason,
        holidayDescription: ev.holidayDescription,
        nextAvailableSlot: ev.nextAvailableSlot ? ev.nextAvailableSlot.toISOString() : null,
        nextAvailableSlotLabel: ev.nextAvailableSlotLabel,
      },
    };
  }

  @Post()
  @UseInterceptors(IdempotencyInterceptor)
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateRentalDto,
  ): Promise<RentalResponse> {
    const created = await this.createRental.execute(
      new CreateRentalCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        dto.customerId,
        dto.vehicleId,
        dto.planCode,
        dto.startAt ? parseBusinessInstant(dto.startAt) : undefined,
        dto.expectedEndAt ? parseBusinessInstant(dto.expectedEndAt) : undefined,
        dto.inquiryId,
      ),
    );
    return toRentalResponse(created);
  }

  @Post('from-reservation/:reservationId')
  @UseInterceptors(IdempotencyInterceptor)
  async createFromReservation(
    @Req() req: AuthenticatedRequest,
    @Param('reservationId', ParseUUIDPipe) reservationId: string,
    @Body() dto: CreateRentalFromReservationDto,
  ): Promise<RentalResponse> {
    const created = await this.createRentalFromReservation.execute(
      new CreateRentalFromReservationCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        reservationId,
        dto.planCode,
        dto.lateArrivalReason,
      ),
    );
    return toRentalResponse(created);
  }

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListRentalsQueryDto,
  ): Promise<RentalResponse[]> {
    const MAX_LIMIT = RENTAL_LIST_MAX_LIMIT;
    const requestedLimit = query.limit ? Number(query.limit) : undefined;
    if (requestedLimit !== undefined && requestedLimit > MAX_LIMIT) {
      throw new BadRequestException(`limit no puede ser mayor a ${MAX_LIMIT}.`);
    }

    let cursor: { createdAt: Date; id: string } | undefined;
    if (query.cursorCreatedAt || query.cursorId) {
      if (!query.cursorCreatedAt || !query.cursorId) {
        throw new BadRequestException(
          'cursorCreatedAt y cursorId deben enviarse juntos para paginar.',
        );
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

    const results = await this.listRentals.execute(
      new ListRentalsQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.status,
        requestedLimit ?? 20,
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

    return results.map((r) => toRentalResponse(r, { canViewActors, actorsMap }));
  }

  @Get(':id')
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetRentalQueryDto,
  ): Promise<RentalResponse> {
    const ctx = await this.workContextAuth.authorize({
      firebaseUid: req.firebaseUid!,
      companyId: query.companyId,
      branchId: query.branchId,
    });
    const canViewActors = await this.matrixAuth.isAllowed(ctx.organizationId, ctx.roleId, 'AUDIT', 'VIEW_ACTORS', { companyId: query.companyId, branchId: query.branchId });
    const rental = await this.getRental.execute(
      new GetRentalQuery(id, req.firebaseUid!, query.companyId, query.branchId),
    );
    const actorsMap =
      canViewActors && this.actorNameResolver && rental.createdBy
        ? await this.actorNameResolver.resolveActors([rental.createdBy], query.companyId)
        : undefined;
    return toRentalResponse(rental, { canViewActors, actorsMap });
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
      entityType: 'rental',
      entityId: id,
      limit: query.limit,
      offset: query.offset,
    });
  }

  /**
   * EXP-01 / BR-EXP-001..005: Expediente digital consolidado del alquiler.
   */
  @Get(':id/file')
  async getFile(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetRentalFileQueryDto,
  ): Promise<RentalFileResponse> {
    return this.getRentalFile.execute(
      new GetRentalFileQuery(id, query.companyId, query.branchId, req.firebaseUid!),
    );
  }

  /**
   * BR-DOC-002/003 (ENTREGA-03): plantilla de contrato vigente que corresponde
   * a la combinacion titular natural/juridica x con/sin conductor.
   */
  @Get(':id/contract-template')
  async contractTemplate(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetContractTemplateQueryDto,
  ): Promise<ContractTemplateSelectionResponse> {
    const variant = query.holderType
      ? {
          holderType: query.holderType,
          withCompanyDriver:
            resolveWithCompanyDriver({
              withCompanyDriver: query.withCompanyDriver === undefined ? undefined : query.withCompanyDriver === 'true',
              withDriver: query.withDriver === undefined ? undefined : query.withDriver === 'true',
            }) === true,
        }
      : undefined;
    const selection = await this.getContractTemplate.execute(
      new GetContractTemplateQuery(id, req.firebaseUid!, query.companyId, query.branchId, variant),
    );
    return {
      rentalId: selection.rentalId,
      variant: selection.variant
        ? { ...selection.variant, withDriver: selection.variant.withCompanyDriver }
        : null,
      requestedType: selection.requestedType,
      fallbackUsed: selection.fallbackUsed,
      template: selection.template
        ? {
            ...selection.template,
            effectiveFrom: selection.template.effectiveFrom ? selection.template.effectiveFrom.toISOString() : null,
          }
        : null,
    };
  }

  @Post(':id/commands/validate-documents')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async validateDocumentsCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ValidateDocumentsDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.validateDocuments.execute(
      new ValidateDocumentsCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        {
          identityDocumentValid: dto.identityDocumentValid ?? false,
          passportValid: dto.passportValid ?? false,
          foreignerCardValid: dto.foreignerCardValid ?? false,
          driverLicenseValid: dto.driverLicenseValid ?? false,
          addressOrStayProofValid: dto.addressOrStayProofValid ?? false,
          rucSheetValid: dto.rucSheetValid ?? false,
          driverIdentityValid: dto.driverIdentityValid ?? false,
          addendumValid: dto.addendumValid ?? false,
          notes: dto.notes,
        },
      ),
    );
    return toRentalResponse(updated);
  }

  @Post(':id/commands/register-alcohol-test')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async registerAlcoholTestCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegisterAlcoholTestDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.registerAlcoholTest.execute(
      new RegisterAlcoholTestCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.result,
        dto.notes,
        dto.reniecVerified === true,
        dto.mtcVerified === true,
        dto.reniecExceptionReason,
      ),
    );
    return toRentalResponse(updated);
  }

  @Post(':id/commands/evaluate-notary')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async evaluateNotaryCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EvaluateNotaryDto,
    @Headers('if-match') ifMatch: string,
  ) {
    const result = await this.evaluateNotary.execute(
      new EvaluateNotaryCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.biometricVerified === true,
        dto.reniecVerified === true,
        dto.reniecExceptionReason,
        dto.identityMode,
        dto.reniecVerifierName,
        dto.reniecResult,
        dto.backgroundCheckReviewed,
        dto.attendanceAt ? new Date(dto.attendanceAt) : undefined,
      ),
    );
    return {
      rental: toRentalResponse(result.rental),
      evaluation: result.evaluation,
    };
  }

  @Post(':id/commands/approve-notary-exception')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async approveNotaryExceptionCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveNotaryExceptionDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.approveNotaryException.execute(
      new ApproveNotaryExceptionCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.justification,
      ),
    );
    return toRentalResponse(updated);
  }

  /** DEC-ALQ-OWN-DRIVER-005: conductor propio autorizado (persona juridica) con su adenda. */
  @Post(':id/commands/register-authorized-driver')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async registerAuthorizedDriverCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegisterAuthorizedDriverDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.registerAuthorizedDriver.execute(
      new RegisterAuthorizedDriverCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.driverCustomerId,
        dto.addendumDocumentRef,
        dto.holderType,
      ),
    );
    return toRentalResponse(updated);
  }

  /** DEC-ALQ-COMPANION-006: acompanante autorizado (persona natural) que firma como responsable. */
  @Post(':id/commands/register-companion')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async registerCompanionCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegisterCompanionDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.registerCompanion.execute(
      new RegisterCompanionCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.companionCustomerId,
        dto.driverCustomerId,
        dto.companionLicenseVerified,
        dto.driverLicenseVerified,
        dto.reason,
        dto.addendumDocumentRef,
        dto.holderType,
      ),
    );
    return toRentalResponse(updated);
  }

  /** DEC-ALQ-DRIVERRATE-001: tarifa diaria manual del conductor de la empresa (prioridad sobre el env). */
  @Post(':id/commands/set-company-driver-daily-rate')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async setCompanyDriverDailyRateCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetCompanyDriverDailyRateDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.setCompanyDriverDailyRate.execute(
      new SetCompanyDriverDailyRateCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.dailyRate,
      ),
    );
    return toRentalResponse(updated);
  }

  @Get('catalogs/company-bank-accounts')
  async listCompanyBankAccounts(
    @Query('companyId', ParseUUIDPipe) companyId: string,
  ) {
    return this.rentals.listCompanyBankAccounts(companyId);
  }

  /**
   * H-X1 (10-dic-2026): fuente única de documentos/datos requeridos por nacionalidad y tipo de documento
   * (alimenta tanto Consulta como el Paso 1 de Alquiler).
   */
  @Get('catalogs/required-documents')
  getRequiredDocumentsCatalog(
    @Query('nationality') nationality?: string,
    @Query('documentType') documentType?: string,
  ): { nationality: 'PERUANO' | 'EXTRANJERO'; items: RequiredDocumentResponse[] } {
    const normalizedNationality =
      nationality?.toUpperCase() === 'EXTRANJERO'
        ? 'EXTRANJERO'
        : nationality?.toUpperCase() === 'PERUANO'
          ? 'PERUANO'
          : undefined;
    const resolved = resolveNationality(normalizedNationality, documentType);
    return {
      nationality: resolved,
      items: requiredDocumentsFor(resolved, documentType).map((doc) => ({
        code: doc.code,
        label: doc.label,
        kind: doc.kind,
        tipo: doc.tipo,
        requerido: doc.requerido,
        field: doc.field,
      })),
    };
  }

  @Post(':id/commands/formalize-contract')
  @HttpCode(200)
  // 29-oct (decision del usuario): formalizar contrato NO exige MFA reciente hasta que el negocio lo apruebe como
  // operacion critica (SDD-TRANSVERSAL 15.5 / TR-03 solo citan ejemplos como liberar garantia).
  @UseInterceptors(IdempotencyInterceptor)
  async formalizeContractCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FormalizeContractDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const guaranteeInput = dto.guaranteePayment ?? dto.payment;
    const rentInput = dto.rentPayment;
    const updated = await this.formalizeContract.execute(
      new FormalizeContractCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.documentRef,
        dto.depositAmount,
        dto.depositCurrency,
        dto.signatureData,
        dto.holderType
          ? { holderType: dto.holderType, withCompanyDriver: resolveWithCompanyDriver(dto) === true }
          : undefined,
        guaranteeInput
          ? {
              method: guaranteeInput.method,
              operationNumber: guaranteeInput.operationNumber,
              payerName: guaranteeInput.payerName,
              payerDocumentNumber: guaranteeInput.payerDocumentNumber,
              payerIsExternalAgent: guaranteeInput.payerIsExternalAgent,
              externalAgentVerified: guaranteeInput.externalAgentVerified === true,
              voucherDocumentId: guaranteeInput.voucherDocumentId,
              secondary: guaranteeInput.secondary,
            }
          : undefined,
        dto.fingerprintTaken === true,
        rentInput
          ? {
              method: rentInput.method,
              amount: rentInput.amount,
              currency: rentInput.currency,
              operationNumber: rentInput.operationNumber,
              payerName: rentInput.payerName,
              payerDocumentNumber: rentInput.payerDocumentNumber,
              voucherDocumentId: rentInput.voucherDocumentId,
              secondary: rentInput.secondary,
            }
          : undefined,
        undefined,
        dto.companyDriverDailyRate,
      ),
    );
    return toRentalResponse(updated);
  }

  @Get(':id/contract/document')
  async getContractDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const doc = await this.getRentalContractDocumentHandler.execute(
      new GetRentalContractDocumentQuery(id, req.firebaseUid!, companyId, branchId),
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.filename}"`);
    return new StreamableFile(doc.buffer);
  }

  @Post(':id/contract/print')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async printContract(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PrintRentalContractDto,
  ) {
    return this.printRentalContract.execute(
      new PrintRentalContractCommand(id, req.firebaseUid!, dto.companyId, dto.branchId, dto.preview),
    );
  }

  @Post(':id/contract/void')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async voidContractNumber(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidContractDto,
  ) {
    return this.voidContractNumberHandler.execute(
      new VoidContractNumberCommand(id, req.firebaseUid!, dto.companyId, dto.branchId, dto.reason, dto.authorizedBy),
    );
  }

  @Post(':id/commands/reopen-contracting')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async reopenContractingCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReopenContractingDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const expectedVersion = parseVersionIfMatch(ifMatch) ?? dto.expectedVersion;
    const updated = await this.reopenContractingHandler.execute(
      new ReopenContractingCommand(id, req.firebaseUid!, dto.companyId, dto.branchId, expectedVersion, dto.reason),
    );
    return toRentalResponse(updated);
  }

  @Get('branches/:branchId/contract-sequences')
  async listBranchContractSequences(
    @Req() req: AuthenticatedRequest,
    @Param('branchId', ParseUUIDPipe) branchId: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
  ) {
    return this.listBranchContractSequencesHandler.execute(
      new ListBranchContractSequencesQuery(req.firebaseUid!, companyId, branchId),
    );
  }

  /**
   * DEC-ALQ-CANCEL-001: cancela el alquiler antes de la entrega (motivo obligatorio: DOCUMENTS_INVALID,
   * CUSTOMER_REJECTED_NOTARY u OTHER con nota). Libera el compromiso del vehiculo.
   */
  @Post(':id/commands/cancel')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async cancelCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelRentalDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const cancelled = await this.cancelRental.execute(
      new CancelRentalCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.reason,
        dto.note,
      ),
    );
    return toRentalResponse(cancelled);
  }

  @Post(':id/commands/complete-delivery')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async completeDeliveryCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteDeliveryDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<RentalResponse> {
    const updated = await this.completeDelivery.execute(
      new CompleteDeliveryCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        dto.photosCount,
        dto.videosCount,
        dto.notes,
      ),
    );
    return toRentalResponse(updated);
  }

  /** C1 (BDD-ALQ 7.1.1): Registra una solicitud de servicio de aeropuerto como cargo adicional manual. */
  @Post(':id/commands/request-airport-service')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async requestAirportServiceCommand(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequestAirportServiceDto,
    @Headers('if-match') ifMatch: string,
  ): Promise<AirportServiceResponse> {
    const created = await this.requestAirportService.execute(
      new RequestRentalAirportServiceCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        parseVersionIfMatch(ifMatch),
        new Date(dto.scheduledAt),
        dto.location,
        dto.additionalAmount,
        dto.notes,
      ),
    );
    return {
      id: created.id,
      targetType: created.targetType,
      targetId: created.targetId,
      scheduledAt: created.scheduledAt.toISOString(),
      location: created.location,
      additionalAmount: created.additionalAmount,
      notes: created.notes,
      registeredBy: created.registeredBy,
      createdAt: created.createdAt.toISOString(),
    };
  }

  /** C1: Obtiene la solicitud de servicio de aeropuerto del alquiler. */
  @Get(':id/airport-service')
  async getAirportServiceEndpoint(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AirportServiceResponse> {
    const record = await this.getAirportService.execute(
      new GetRentalAirportServiceQuery(id),
    );
    return {
      id: record.id,
      targetType: record.targetType,
      targetId: record.targetId,
      scheduledAt: record.scheduledAt.toISOString(),
      location: record.location,
      additionalAmount: record.additionalAmount,
      notes: record.notes,
      registeredBy: record.registeredBy,
      createdAt: record.createdAt.toISOString(),
    };
  }
}
