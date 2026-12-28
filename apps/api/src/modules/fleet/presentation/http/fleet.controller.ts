import { pickVehicleTemplateData } from '../../domain/vehicle-template-data';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { RequestPhotoUploadSessionHandler } from '../../application/commands/request-photo-upload-session.handler';
import { RequestPhotoUploadSessionDto } from './dto/request-photo-upload-session.dto';
import { PhotoUploadSessionResponse } from './dto/photo-upload-session.response';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import { CreateVehicleHandler } from '../../application/commands/create-vehicle.handler';
import { CreateVehicleCommand } from '../../application/commands/create-vehicle.command';
import { UpdateVehicleStatusHandler } from '../../application/commands/update-vehicle-status.handler';
import { UpdateVehicleHandler } from '../../application/commands/update-vehicle.handler';
import { CorrectVehiclePlateHandler } from '../../application/commands/correct-vehicle-plate.handler';
import { CorrectVehiclePlateDto } from './dto/correct-vehicle-plate.dto';
import { UpdateVehicleStatusCommand } from '../../application/commands/update-vehicle-status.command';
import { UpdateVehicleCommand } from '../../application/commands/update-vehicle.command';
import { ListVehiclesHandler } from '../../application/queries/list-vehicles.handler';
import { ListVehiclesQuery } from '../../application/queries/list-vehicles.query';
import { GetVehicleHandler } from '../../application/queries/get-vehicle.handler';
import { GetVehicleQuery } from '../../application/queries/get-vehicle.query';
import { CreateVehicleDto } from './dto/create-vehicle.dto';
import { UpdateVehicleStatusDto } from './dto/update-vehicle-status.dto';
import { UpdateVehicleDto } from './dto/update-vehicle.dto';
import { ListVehiclesQueryDto } from './dto/list-vehicles-query.dto';
import { GetVehicleQueryDto } from './dto/get-vehicle-query.dto';
import { ListVehiclesResponse, VehicleResponse } from './dto/vehicle.response';
import { toVehicleResponse } from './vehicle.mapper';
import { VehiclePhotoStoragePort } from '../../application/ports/vehicle-photo-storage.port';

import { RecordVehicleOperationalFormatHandler } from '../../application/commands/record-vehicle-operational-format.handler';
import { ListVehicleOperationalRecordsHandler } from '../../application/queries/list-vehicle-operational-records.handler';
import { ListVehicleRioHandler } from '../../application/queries/list-vehicle-rio.handler';
import { GetVehicleOperationalRecordDocumentHandler } from '../../application/queries/get-vehicle-operational-record-document.handler';
import { ListVehicleOperationalRemindersHandler } from '../../application/queries/list-vehicle-operational-reminders.handler';
import { ListVehicleRioQueryDto } from './dto/list-vehicle-rio-query.dto';
import { RecordVehicleOperationalFormatDto } from './dto/record-vehicle-operational-format.dto';
import { ClassifyOperationalObservationDto } from './dto/classify-operational-observation.dto';
import { ClassifyOperationalObservationCommand } from '../../application/commands/classify-operational-observation.command';
import { ClassifyOperationalObservationHandler } from '../../application/commands/classify-operational-observation.handler';
import { SubsanateOperationalObservationDto } from './dto/subsanate-operational-observation.dto';
import { resolveOperationalPerformedBy, withTypedResponsable } from './operational-performed-by';
import { SubsanateOperationalObservationCommand } from '../../application/commands/subsanate-operational-observation.command';
import { SubsanateOperationalObservationHandler } from '../../application/commands/subsanate-operational-observation.handler';
import { RegisteredByAuditService } from '../../../audit/application/services/registered-by-audit.service';
import { FleetAccessService } from '../../application/services/fleet-access.service';
import { ReservationDepositPolicyPort } from '../../../parameters/application/ports/reservation-deposit-policy.port';
import { VEHICLE_CATEGORY_CATALOG } from '../../domain/vehicle-categories';
import { RequestVehicleDocumentUploadSessionHandler } from '../../application/commands/request-vehicle-document-upload-session.handler';
import { UpsertVehicleDocumentHandler } from '../../application/commands/upsert-vehicle-document.handler';
import { ListVehicleDocumentsHandler } from '../../application/queries/list-vehicle-documents.handler';
import { RequestVehicleDocumentUploadSessionDto, UpsertVehicleDocumentDto } from './dto/vehicle-document.dto';

@Controller('fleet')
@UseGuards(FirebaseAuthGuard)
export class FleetController {
  constructor(
    private readonly createVehicleHandler: CreateVehicleHandler,
    private readonly updateVehicleStatusHandler: UpdateVehicleStatusHandler,
    private readonly updateVehicleHandler: UpdateVehicleHandler,
    private readonly listVehiclesHandler: ListVehiclesHandler,
    private readonly getVehicleHandler: GetVehicleHandler,
    private readonly requestPhotoUploadSessionHandler: RequestPhotoUploadSessionHandler,
    private readonly photoStorage: VehiclePhotoStoragePort,
    private readonly recordVehicleOperationalFormatHandler: RecordVehicleOperationalFormatHandler,
    private readonly listVehicleOperationalRecordsHandler: ListVehicleOperationalRecordsHandler,
    private readonly listVehicleRioHandler: ListVehicleRioHandler,
    private readonly getVehicleOperationalRecordDocumentHandler: GetVehicleOperationalRecordDocumentHandler,
    private readonly listVehicleOperationalRemindersHandler: ListVehicleOperationalRemindersHandler,
    private readonly subsanateOperationalObservationHandler: SubsanateOperationalObservationHandler,
    private readonly classifyOperationalObservationHandler: ClassifyOperationalObservationHandler,
    @Optional() private readonly registeredByAudit?: RegisteredByAuditService,
    @Optional() private readonly fleetAccess?: FleetAccessService,
    @Optional() private readonly reservationDepositPolicy?: ReservationDepositPolicyPort,
    @Optional() private readonly correctVehiclePlateHandler?: CorrectVehiclePlateHandler,
    @Optional() private readonly requestVehicleDocumentUploadSessionHandler?: RequestVehicleDocumentUploadSessionHandler,
    @Optional() private readonly upsertVehicleDocumentHandler?: UpsertVehicleDocumentHandler,
    @Optional() private readonly listVehicleDocumentsHandler?: ListVehicleDocumentsHandler,
  ) {}

  private async withSignedPhotoUrl(response: VehicleResponse): Promise<VehicleResponse> {
    if (!response.photoUrl) return response;
    return { ...response, photoUrl: await this.photoStorage.generateSignedReadUrl(response.photoUrl) };
  }

  @Post('vehicles/photo-upload-sessions')
  @HttpCode(HttpStatus.CREATED)
  async requestPhotoUploadSession(
    @Req() req: AuthenticatedRequest,
    @Body() dto: RequestPhotoUploadSessionDto,
  ): Promise<PhotoUploadSessionResponse> {
    return this.requestPhotoUploadSessionHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId: dto.companyId,
      branchId: dto.branchId,
      contentType: dto.contentType,
      contentLength: dto.contentLength,
    });
  }

  /** 18-dic-2026 (#64/#8, REQ-VR-28): URL firmada para subir tarjeta de propiedad / SOAT / revisión técnica. */
  @Post('vehicles/:vehicleId/documents/upload-session')
  @HttpCode(HttpStatus.CREATED)
  async requestVehicleDocumentUploadSession(
    @Req() req: AuthenticatedRequest,
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Body() dto: RequestVehicleDocumentUploadSessionDto,
  ): Promise<{ uploadUrl: string; objectUrl: string }> {
    return this.requestVehicleDocumentUploadSessionHandler!.execute({
      firebaseUid: req.firebaseUid!,
      companyId: dto.companyId,
      branchId: dto.branchId,
      vehicleId,
      type: dto.type,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
    });
  }

  /** Registra o reemplaza el documento vigente (uno por tipo). Responde el ítem resultante (misma forma que el GET). */
  @Put('vehicles/:vehicleId/documents/:type')
  @UseInterceptors(IdempotencyInterceptor)
  async upsertVehicleDocument(
    @Req() req: AuthenticatedRequest,
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Param('type') type: string,
    @Body() dto: UpsertVehicleDocumentDto,
  ) {
    const item = await this.upsertVehicleDocumentHandler!.execute({
      firebaseUid: req.firebaseUid!,
      companyId: dto.companyId,
      branchId: dto.branchId,
      vehicleId,
      type,
      objectUrl: dto.objectUrl,
      contentType: dto.contentType,
      fileName: dto.fileName,
      expiresAt: dto.expiresAt,
      expectedVersion: dto.expectedVersion,
    });
    return item.fileUrl ? { ...item, fileUrl: await this.photoStorage.generateSignedReadUrl(item.fileUrl) } : item;
  }

  @Get('vehicles/:vehicleId/documents')
  async listVehicleDocuments(
    @Req() req: AuthenticatedRequest,
    @Param('vehicleId', ParseUUIDPipe) vehicleId: string,
    @Query() query: GetVehicleQueryDto,
  ) {
    return this.listVehicleDocumentsHandler!.execute({
      firebaseUid: req.firebaseUid!,
      companyId: query.companyId,
      branchId: query.branchId,
      vehicleId,
    });
  }

  @Get('categories')
  listVehicleCategories() {
    return { items: VEHICLE_CATEGORY_CATALOG };
  }

  @Post('vehicles')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(IdempotencyInterceptor)
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateVehicleDto,
  ): Promise<VehicleResponse> {
    const vehicle = await this.createVehicleHandler.execute(
      new CreateVehicleCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        dto.plate,
        dto.brand,
        dto.model,
        dto.passengerCapacity,
        dto.year,
        dto.color,
        dto.category,
        dto.status,
        dto.dailyRate,
        dto.photoUrl,
        dto.assignedBranchId,
        dto.depositMinimum,
        dto.fuelPrice,
        dto.suitableForTrocha,
        dto.rateNormal,
        dto.ratePlus,
        dto.rateLibre,
        dto.fuelPenaltyPerLine,
        dto.fuelMaxLines,
        dto.seatCount,
        dto.video360Url,
        pickVehicleTemplateData(dto),
        dto.transmission,
      ),
    );

    return this.withSignedPhotoUrl(toVehicleResponse(vehicle));
  }

  @Get('vehicles')
  async list(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListVehiclesQueryDto,
  ): Promise<ListVehiclesResponse> {
    const result = await this.listVehiclesHandler.execute(
      new ListVehiclesQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.filterBranchId,
        query.status,
        query.search,
        query.limit,
        query.offset,
        query.availableFrom,
        query.availableTo,
      ),
    );

    const canViewActors = this.registeredByAudit
      ? await this.registeredByAudit.canViewActors({
          firebaseUid: req.firebaseUid!,
          companyId: query.companyId,
          branchId: query.branchId,
        })
      : false;
    const actorsMap =
      canViewActors && this.registeredByAudit
        ? await this.registeredByAudit.resolveActors(
            result.items.map((v) => v.createdBy),
            query.companyId,
          )
        : undefined;

    const items = await Promise.all(
      result.items.map(async (v) => {
        const base = await this.withSignedPhotoUrl(toVehicleResponse(v));
        return {
          ...base,
          ...(canViewActors && this.registeredByAudit
            ? this.registeredByAudit.format({
                createdBy: v.createdBy,
                createdByName: v.createdByName,
                createdAt: v.createdAt,
                actorsMap,
              })
            : {}),
        };
      }),
    );

    return { items, total: result.total };
  }

  @Get('vehicles/:id')
  async get(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetVehicleQueryDto,
  ): Promise<VehicleResponse> {
    const vehicle = await this.getVehicleHandler.execute(
      new GetVehicleQuery(req.firebaseUid!, id, query.companyId, query.branchId),
    );
    const canViewActors = this.registeredByAudit
      ? await this.registeredByAudit.canViewActors({
          firebaseUid: req.firebaseUid!,
          companyId: query.companyId,
          branchId: query.branchId,
        })
      : false;
    const actorsMap =
      canViewActors && this.registeredByAudit && vehicle.createdBy
        ? await this.registeredByAudit.resolveActors([vehicle.createdBy], query.companyId)
        : undefined;

    const base = await this.withSignedPhotoUrl(toVehicleResponse(vehicle));
    return {
      ...base,
      ...(canViewActors && this.registeredByAudit
        ? this.registeredByAudit.format({
            createdBy: vehicle.createdBy,
            createdByName: vehicle.createdByName,
            createdAt: vehicle.createdAt,
            actorsMap,
          })
        : {}),
    };
  }

  @Patch('vehicles/:id/status')
  @UseInterceptors(IdempotencyInterceptor)
  async updateStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleStatusDto,
  ): Promise<VehicleResponse> {
    const vehicle = await this.updateVehicleStatusHandler.execute(
      new UpdateVehicleStatusCommand(
        req.firebaseUid!,
        id,
        dto.companyId,
        dto.branchId,
        dto.status,
      ),
    );

    return this.withSignedPhotoUrl(toVehicleResponse(vehicle));
  }

  @Patch('vehicles/:id/plate')
  @UseInterceptors(IdempotencyInterceptor)
  async correctPlate(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectVehiclePlateDto,
  ): Promise<VehicleResponse> {
    if (!this.correctVehiclePlateHandler) {
      throw new Error('CorrectVehiclePlateHandler no configurado.');
    }
    const vehicle = await this.correctVehiclePlateHandler.execute({
      firebaseUid: req.firebaseUid!,
      vehicleId: id,
      companyId: dto.companyId,
      branchId: dto.branchId,
      plate: dto.plate,
      reason: dto.reason,
    });
    return this.withSignedPhotoUrl(toVehicleResponse(vehicle));
  }

  @Patch('vehicles/:id')
  @UseInterceptors(IdempotencyInterceptor)
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVehicleDto,
  ): Promise<VehicleResponse> {
    const vehicle = await this.updateVehicleHandler.execute(
      new UpdateVehicleCommand(
        req.firebaseUid!,
        id,
        dto.companyId,
        dto.branchId,
        dto.brand,
        dto.model,
        dto.year,
        dto.color,
        dto.category,
        dto.dailyRate,
        dto.depositMinimum,
        dto.passengerCapacity,
        dto.fuelPrice,
        dto.photoUrl,
        dto.assignedBranchId,
        dto.thirdPathEligible,
        dto.suitableForTrocha,
        dto.rateNormal,
        dto.ratePlus,
        dto.rateLibre,
        dto.fuelPenaltyPerLine,
        dto.fuelMaxLines,
        dto.seatCount,
        dto.video360Url,
        pickVehicleTemplateData(dto),
        dto.transmission,
      ),
    );

    return this.withSignedPhotoUrl(toVehicleResponse(vehicle));
  }

  @Post('vehicles/:id/operational-records')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(IdempotencyInterceptor)
  async recordOperationalFormat(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordVehicleOperationalFormatDto,
  ) {
    return this.recordVehicleOperationalFormatHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId: dto.companyId,
      branchId: dto.branchId,
      vehicleId: id,
      formatType: dto.formatType,
      processType: dto.processType,
      processId: dto.processId,
      odometerKm: dto.odometerKm,
      fuelLevelLines: dto.fuelLevelLines,
      data: withTypedResponsable(dto.data, dto.performedBy),
      observations: dto.observations,
      performedBy: resolveOperationalPerformedBy(dto.performedBy, dto.processType, req.firebaseUid!),
      performedAt: dto.performedAt ? new Date(dto.performedAt) : undefined,
    });
  }

  @Get('vehicles/:id/operational-records')
  async listOperationalRecords(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Query('formatType') formatType?: string,
    @Query('observationStatus') observationStatus?: string,
    @Query('severityGrade') severityGrade?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.listVehicleOperationalRecordsHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId,
      branchId,
      vehicleId: id,
      formatType,
      observationStatus,
      severityGrade,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('vehicles/:id/operational-observations')
  async listOperationalObservations(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Query('observationStatus') observationStatus?: string,
    @Query('severityGrade') severityGrade?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.listVehicleOperationalRecordsHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId,
      branchId,
      vehicleId: id,
      formatType: 'FORMATO_05_RIO',
      observationStatus: observationStatus ?? 'PENDIENTE',
      severityGrade,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('vehicles/:id/rio')
  async listVehicleRio(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListVehicleRioQueryDto,
  ) {
    return this.listVehicleRioHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId: query.companyId,
      branchId: query.branchId,
      vehicleId: id,
      processType: query.processType,
      processId: query.processId,
      from: query.from,
      to: query.to,
      severityGrade: query.severityGrade,
      observationStatus: query.observationStatus,
      limit: query.limit,
      cursorPerformedAt: query.cursorPerformedAt,
      cursorId: query.cursorId,
    });
  }

  @Get('operational-reminders')
  async listOperationalReminders(
    @Req() req: AuthenticatedRequest,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Query('status') status?: 'PENDING' | 'COMPLETED' | 'OVERDUE',
  ) {
    return this.listVehicleOperationalRemindersHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId,
      branchId,
      status,
    });
  }

  @Get('operational-records/:id/document')
  async getOperationalRecordDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
  ) {
    return this.getVehicleOperationalRecordDocumentHandler.execute({
      firebaseUid: req.firebaseUid!,
      companyId,
      branchId,
      recordId: id,
    });
  }

  @Post('operational-records/:id/commands/subsanate')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async subsanateOperationalObservation(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubsanateOperationalObservationDto,
  ) {
    return this.subsanateOperationalObservationHandler.execute(
      new SubsanateOperationalObservationCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        id,
        dto.subsanacionAction,
        dto.actorName,
      ),
    );
  }

  @Post('operational-records/:id/commands/classify')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(IdempotencyInterceptor)
  async classifyOperationalObservation(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClassifyOperationalObservationDto,
  ) {
    return this.classifyOperationalObservationHandler.execute(
      new ClassifyOperationalObservationCommand(req.firebaseUid!, dto.companyId, dto.branchId, id, dto.severityGrade),
    );
  }

  /**
   * C4 Ronda 4 (11-dic-2026): expone el monto de reserva vigente del sistema (parámetro versionado ADM-03)
   * a cualquier rol con permiso FLEET.READ, sin exigir MANAGE_PARAMETERS, para el aviso F-01 en Flota.
   */
  @Get('reservation-deposit-policy')
  async getReservationDepositPolicy(
    @Req() req: AuthenticatedRequest,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
  ): Promise<{ amount: number; currency: string; version: number; effectiveFrom: string | null }> {
    const { context } = await this.fleetAccess!.authorize(
      { firebaseUid: req.firebaseUid!, companyId, branchId },
      'READ',
    );
    const current = await this.reservationDepositPolicy!.getCurrent(context.organizationId);
    return {
      amount: Number(current.amount),
      currency: current.currency,
      version: current.version,
      effectiveFrom: current.effectiveFrom ? current.effectiveFrom.toISOString() : null,
    };
  }
}
