import { Module } from '@nestjs/common';
import { SyncConflictsModule } from '../sync-conflicts/sync-conflicts.module';
import { RentalsController } from './presentation/http/rentals.controller';
import { RentalsEvidenceController } from './presentation/http/rentals-evidence.controller';
import { RentalsExtensionsController } from './presentation/http/rentals-extensions.controller';
import { CreateRentalHandler } from './application/commands/create-rental.handler';
import { CreateRentalFromReservationHandler } from './application/commands/create-rental-from-reservation.handler';
import { ValidateDocumentsHandler } from './application/commands/validate-documents.handler';
import { RegisterAlcoholTestHandler } from './application/commands/register-alcohol-test.handler';
import { EvaluateNotaryHandler } from './application/commands/evaluate-notary.handler';
import { RegisterAuthorizedDriverHandler } from './application/commands/register-authorized-driver.handler';
import { RegisterCompanionHandler } from './application/commands/register-companion.handler';
import { SetCompanyDriverDailyRateHandler } from './application/commands/set-company-driver-daily-rate.handler';
import { ApproveNotaryExceptionHandler } from './application/commands/approve-notary-exception.handler';
import { FormalizeContractHandler } from './application/commands/formalize-contract.handler';
import { PrintRentalContractHandler } from './application/commands/print-rental-contract.handler';
import { VoidContractNumberHandler } from './application/commands/void-contract-number.handler';
import { ReopenContractingHandler } from './application/commands/reopen-contracting.handler';
import { ListBranchContractSequencesHandler } from './application/queries/list-branch-contract-sequences.handler';
import { CompleteDeliveryHandler } from './application/commands/complete-delivery.handler';
import { CancelRentalHandler } from './application/commands/cancel-rental.handler';
import { RecordCompanyExpenseHandler } from './application/commands/record-company-expense.handler';
import { RequestEvidenceUploadSessionHandler } from './application/commands/request-evidence-upload-session.handler';
import { RecordEvidenceHandler } from './application/commands/record-evidence.handler';
import { RentalEvidenceRemovalService } from './application/services/rental-evidence-removal.service';
import { DeleteEvidenceHandler } from './application/commands/delete-evidence.handler';
import { ListRentalEvidenceHandler } from './application/queries/list-rental-evidence.handler';
import { RequestExtensionHandler } from './application/commands/request-extension.handler';
import { AuthorizeExtensionHandler } from './application/commands/authorize-extension.handler';
import { RejectExtensionHandler } from './application/commands/reject-extension.handler';
import { ReportExtensionBreachHandler } from './application/commands/report-extension-breach.handler';
import { GetRentalHandler } from './application/queries/get-rental.handler';
import { GetRentalFileHandler } from './application/queries/get-rental-file.handler';
import { ListRentalsHandler } from './application/queries/list-rentals.handler';
import { GetContractTemplateHandler } from './application/queries/get-contract-template.handler';
import { GetRentalContractDocumentHandler } from './application/queries/get-rental-contract-document.handler';
import { ContractTemplateResolver } from './application/services/contract-template-resolver';
import { NotaryScheduleService } from './application/services/notary-schedule.service';
import { RentalRepositoryPort } from './application/ports/rental-repository.port';
import { RentalEvidenceRepositoryPort } from './application/ports/rental-evidence-repository.port';
import { RentalEvidenceStoragePort } from './application/ports/rental-evidence-storage.port';
import { PrismaRentalRepository } from './infrastructure/persistence/prisma-rental.repository';
import { PrismaRentalExtensionPersistence } from './infrastructure/persistence/prisma-rental-extension.persistence';
import { PrismaRentalNotaryContractPersistence } from './infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { PrismaRentalEvidenceRepository } from './infrastructure/persistence/prisma-rental-evidence.repository';
import { GcsRentalEvidenceService } from './infrastructure/storage/gcs-rental-evidence.service';
import { RequestRentalDocumentUploadSessionHandler } from './application/commands/request-rental-document-upload-session.handler';
import { RecordRentalDocumentHandler } from './application/commands/record-rental-document.handler';
import { ListRentalDocumentsHandler } from './application/queries/list-rental-documents.handler';
import { RentalDocumentRepositoryPort } from './application/ports/rental-document-repository.port';
import { RentalDocumentStoragePort } from './application/ports/rental-document-storage.port';
import { PrismaRentalDocumentRepository } from './infrastructure/persistence/prisma-rental-document.repository';
import { GcsRentalDocumentService } from './infrastructure/storage/gcs-rental-document.service';
import { UsersModule } from '../users/users.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { AuditModule } from '../audit/audit.module';
import { OutboxModule } from '../outbox/outbox.module';
import { FleetModule } from '../fleet/fleet.module';
import { TemplatesModule } from '../templates/templates.module';
import { RentalCreationGuard } from './application/services/rental-creation.guard';
import { RecentAuthGuard } from '../users/infrastructure/auth/recent-auth.guard';
import { RentalDocumentsController } from './presentation/http/rental-documents.controller';
import { RentalCompanyExpensesController } from './presentation/http/rental-company-expenses.controller';
import { RequestRentalAirportServiceHandler } from './application/commands/request-airport-service.handler';
import { GetRentalAirportServiceHandler } from './application/queries/get-rental-airport-service.handler';
import { AirportServiceRepositoryPort } from '../reservations/application/ports/airport-service-repository.port';
import { PrismaAirportServiceRepository } from '../reservations/infrastructure/persistence/prisma-airport-service.repository';

@Module({
  imports: [UsersModule, AuthorizationModule, AuditModule, OutboxModule, FleetModule, TemplatesModule, SyncConflictsModule],
  controllers: [
    RentalsController,
    RentalsEvidenceController,
    RentalsExtensionsController,
    RentalDocumentsController,
    RentalCompanyExpensesController,
  ],
  providers: [
    CreateRentalHandler,
    CreateRentalFromReservationHandler,
    ValidateDocumentsHandler,
    RegisterAlcoholTestHandler,
    EvaluateNotaryHandler,
    ApproveNotaryExceptionHandler,
    RegisterAuthorizedDriverHandler,
    RegisterCompanionHandler,
    SetCompanyDriverDailyRateHandler,
    FormalizeContractHandler,
    PrintRentalContractHandler,
    VoidContractNumberHandler,
    ReopenContractingHandler,
    ListBranchContractSequencesHandler,
    CompleteDeliveryHandler,
    CancelRentalHandler,
    RecordCompanyExpenseHandler,
    RequestEvidenceUploadSessionHandler,
    RecordEvidenceHandler,
    DeleteEvidenceHandler,
    RentalEvidenceRemovalService,
    ListRentalEvidenceHandler,
    RequestExtensionHandler,
    AuthorizeExtensionHandler,
    RejectExtensionHandler,
    ReportExtensionBreachHandler,
    GetRentalHandler,
    GetRentalFileHandler,
    ListRentalsHandler,
    GetContractTemplateHandler,
    GetRentalContractDocumentHandler,
    ContractTemplateResolver,
    NotaryScheduleService,
    PrismaRentalExtensionPersistence,
    PrismaRentalNotaryContractPersistence,
    RequestRentalDocumentUploadSessionHandler,
    RecordRentalDocumentHandler,
    ListRentalDocumentsHandler,
    RentalCreationGuard,
    RecentAuthGuard,
    RequestRentalAirportServiceHandler,
    GetRentalAirportServiceHandler,
    { provide: RentalRepositoryPort, useClass: PrismaRentalRepository },
    { provide: RentalEvidenceRepositoryPort, useClass: PrismaRentalEvidenceRepository },
    { provide: RentalEvidenceStoragePort, useClass: GcsRentalEvidenceService },
    { provide: RentalDocumentRepositoryPort, useClass: PrismaRentalDocumentRepository },
    { provide: RentalDocumentStoragePort, useClass: GcsRentalDocumentService },
    { provide: AirportServiceRepositoryPort, useClass: PrismaAirportServiceRepository },
  ],
  exports: [RentalRepositoryPort, RentalDocumentRepositoryPort, RentalCreationGuard, RentalEvidenceRemovalService],
})
export class RentalsModule {}
