import { Module } from '@nestjs/common';
import { FleetController } from './presentation/http/fleet.controller';
import { CreateVehicleHandler } from './application/commands/create-vehicle.handler';
import { UpdateVehicleStatusHandler } from './application/commands/update-vehicle-status.handler';
import { UpdateVehicleHandler } from './application/commands/update-vehicle.handler';
import { CorrectVehiclePlateHandler } from './application/commands/correct-vehicle-plate.handler';
import { ListVehiclesHandler } from './application/queries/list-vehicles.handler';
import { GetVehicleHandler } from './application/queries/get-vehicle.handler';
import { RequestPhotoUploadSessionHandler } from './application/commands/request-photo-upload-session.handler';
import { FleetVehicleRepositoryPort } from './application/ports/fleet-vehicle-repository.port';
import { VehiclePhotoStoragePort } from './application/ports/vehicle-photo-storage.port';
import { PrismaFleetVehicleRepository } from './infrastructure/persistence/prisma-fleet-vehicle.repository';
import { GcsVehiclePhotoService } from './infrastructure/storage/gcs-vehicle-photo.service';
import { FleetAccessService } from './application/services/fleet-access.service';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ParametersModule } from '../parameters/parameters.module';

import { RecordVehicleOperationalFormatHandler } from './application/commands/record-vehicle-operational-format.handler';
import { ClassifyOperationalObservationHandler } from './application/commands/classify-operational-observation.handler';
import { SubsanateOperationalObservationHandler } from './application/commands/subsanate-operational-observation.handler';
import { ListVehicleOperationalRecordsHandler } from './application/queries/list-vehicle-operational-records.handler';
import { ListVehicleRioHandler } from './application/queries/list-vehicle-rio.handler';
import { GetVehicleOperationalRecordDocumentHandler } from './application/queries/get-vehicle-operational-record-document.handler';
import { ListVehicleOperationalRemindersHandler } from './application/queries/list-vehicle-operational-reminders.handler';
import { VehicleFormatReminderScheduler } from './application/services/vehicle-format-reminder.scheduler';
import { VehicleOperationalAvailabilityService } from './application/services/vehicle-operational-availability.service';
import { FiviAlertService } from './application/services/fivi-alert.service';
import { VehicleObservationRioService } from './application/services/vehicle-observation-rio.service';
import { RequestVehicleDocumentUploadSessionHandler } from './application/commands/request-vehicle-document-upload-session.handler';
import { UpsertVehicleDocumentHandler } from './application/commands/upsert-vehicle-document.handler';
import { ListVehicleDocumentsHandler } from './application/queries/list-vehicle-documents.handler';
import { VehicleDocumentStatusService } from './application/services/vehicle-document-status.service';
import { VehicleDocumentExpiryAlertService } from './application/services/vehicle-document-expiry-alert.service';
import { FiviAlertScheduler } from './infrastructure/scheduling/fivi-alert.scheduler';

@Module({
  imports: [UsersModule, AuthorizationModule, AuditModule, OutboxModule, ParametersModule],
  controllers: [FleetController],
  providers: [
    FleetAccessService,
    CreateVehicleHandler,
    UpdateVehicleStatusHandler,
    UpdateVehicleHandler,
    CorrectVehiclePlateHandler,
    ListVehiclesHandler,
    GetVehicleHandler,
    RequestPhotoUploadSessionHandler,
    RecordVehicleOperationalFormatHandler,
    SubsanateOperationalObservationHandler,
    ClassifyOperationalObservationHandler,
    ListVehicleOperationalRecordsHandler,
    ListVehicleRioHandler,
    GetVehicleOperationalRecordDocumentHandler,
    ListVehicleOperationalRemindersHandler,
    VehicleFormatReminderScheduler,
    VehicleOperationalAvailabilityService,
    VehicleObservationRioService,
    FiviAlertService,
    FiviAlertScheduler,
    RequestVehicleDocumentUploadSessionHandler,
    UpsertVehicleDocumentHandler,
    ListVehicleDocumentsHandler,
    VehicleDocumentStatusService,
    VehicleDocumentExpiryAlertService,
    { provide: FleetVehicleRepositoryPort, useClass: PrismaFleetVehicleRepository },
    { provide: VehiclePhotoStoragePort, useClass: GcsVehiclePhotoService },
  ],
  exports: [FleetVehicleRepositoryPort, VehiclePhotoStoragePort, VehicleFormatReminderScheduler, VehicleOperationalAvailabilityService, VehicleObservationRioService, VehicleDocumentStatusService],
})
export class FleetModule {}
