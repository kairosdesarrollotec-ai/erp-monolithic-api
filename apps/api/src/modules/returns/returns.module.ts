import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { AuditModule } from '../audit/audit.module';
import { OutboxModule } from '../outbox/outbox.module';
import { RentalsModule } from '../rentals/rentals.module';
import { FleetModule } from '../fleet/fleet.module';
import { SyncConflictsModule } from '../sync-conflicts/sync-conflicts.module';
import { ReturnsController } from './presentation/http/returns.controller';
import { ReturnEvidenceController } from './presentation/http/return-evidence.controller';
import { ReturnAccessService } from './application/services/return-access.service';
import { CreateReturnHandler } from './application/commands/create-return.handler';
import { ReceiveProvisionalHandler } from './application/commands/receive-provisional.handler';
import { RegisterReturnAlcoholTestHandler } from './application/commands/register-alcohol-test.handler';
import { ResolveAlcoholEscalationHandler } from './application/commands/resolve-alcohol-escalation.handler';
import { CompleteInspectionHandler } from './application/commands/complete-inspection.handler';
import { AssessDamageHandler } from './application/commands/assess-damage.handler';
import { ChargeImmobilizationHandler } from './application/commands/charge-immobilization.handler';
import { RegisterReturnLateChargeHandler } from './application/commands/register-late-charge.handler';
import { RegisterReturnFuelPenaltyHandler } from './application/commands/register-fuel-penalty.handler';
import { CloseFinancialHandler } from './application/commands/close-financial.handler';
import { CloseReturnHandler } from './application/commands/close-return.handler';
import { RecordMechanicReportHandler } from './application/commands/record-mechanic-report.handler';
import { RecordHolderNotificationHandler } from './application/commands/record-holder-notification.handler';
import { EscalateLegalHandler } from './application/commands/escalate-legal.handler';
import { RequestReturnEvidenceUploadSessionHandler } from './application/commands/request-return-evidence-upload-session.handler';
import { RecordReturnEvidenceHandler } from './application/commands/record-return-evidence.handler';
import { ReturnEvidenceRemovalService } from './application/services/return-evidence-removal.service';
import { DeleteReturnEvidenceHandler } from './application/commands/delete-return-evidence.handler';
import { GetReturnHandler } from './application/queries/get-return.handler';
import { GetCosmeticTariffHandler } from './application/queries/get-cosmetic-tariff.handler';
import { ListReturnsHandler } from './application/queries/list-returns.handler';
import { ListReturnEvidenceHandler } from './application/queries/list-return-evidence.handler';
import { ReturnRepositoryPort } from './application/ports/return-repository.port';
import { ReturnEvidenceStoragePort } from './application/ports/return-evidence-storage.port';
import { ReturnCustomerRiskPort } from './application/ports/return-customer-risk.port';
import { ReturnDepositSettlementPort } from './application/ports/return-deposit-settlement.port';
import { ReturnOpenIncidentsPort } from './application/ports/return-open-incidents.port';
import { PrismaReturnRepository } from './infrastructure/persistence/prisma-return.repository';
import { PrismaReturnDamagePersistence } from './infrastructure/persistence/prisma-return-damage.persistence';
import { PrismaImmobilizationChargePersistence } from './infrastructure/persistence/prisma-immobilization-charge.persistence';
import { PrismaReturnEvidencePersistence } from './infrastructure/persistence/prisma-return-evidence.persistence';
import { PrismaReturnCustomerRiskPersistence } from './infrastructure/persistence/prisma-return-customer-risk.persistence';
import { PrismaReturnDepositSettlementPersistence } from './infrastructure/persistence/prisma-return-deposit-settlement.persistence';
import { PrismaReturnOpenIncidentsPersistence } from './infrastructure/persistence/prisma-return-open-incidents.persistence';
import { GcsReturnEvidenceService } from './infrastructure/storage/gcs-return-evidence.service';
import { LocalReturnEvidenceService } from './infrastructure/storage/local-return-evidence.service';
import { isLocalDevStorageEnabled } from '../../common/storage/local-dev-storage';
import { TemplatesModule } from '../templates/templates.module';
import { GenerateDueReturnRemindersHandler } from './application/commands/generate-due-return-reminders.handler';
import { RegisterReturnReminderHandler } from './application/commands/register-return-reminder.handler';
import { ListReturnRemindersHandler } from './application/queries/list-return-reminders.handler';
import { ListReturnAlertsHandler } from './application/queries/list-return-alerts.handler';
import { ReturnReminderRepositoryPort } from './application/ports/return-reminder-repository.port';
import { ReturnAlertRepositoryPort } from './application/ports/return-alert-repository.port';
import { ReturnVehicleCommitmentPort } from './application/ports/return-vehicle-commitment.port';
import { PrismaReturnReminderPersistence } from './infrastructure/persistence/prisma-return-reminder.persistence';
import { PrismaReturnAlertPersistence } from './infrastructure/persistence/prisma-return-alert.persistence';
import { PrismaReturnVehicleCommitmentPersistence } from './infrastructure/persistence/prisma-return-vehicle-commitment.persistence';
import { ReturnReminderScheduler } from './infrastructure/scheduling/return-reminder.scheduler';
import { ReturnAlertScheduler } from './infrastructure/scheduling/return-alert.scheduler';
import { PublishReturnDashboardAlertsHandler } from './application/commands/publish-return-dashboard-alerts.handler';
import { ReturnDashboardAlertPort } from './application/ports/return-dashboard-alert.port';
import { ReturnFuelReadingsPort } from './application/ports/return-fuel-readings.port';
import { PrismaReturnFuelReadingsPersistence } from './infrastructure/persistence/prisma-return-fuel-readings.persistence';
import { ReturnBellNotificationPort } from './application/ports/return-bell-notification.port';
import { PrismaReturnBellNotificationPersistence } from './infrastructure/persistence/prisma-return-bell-notification.persistence';
import { ReturnAlertRecipientsPort } from './application/ports/return-alert-recipients.port';
import { MatrixReturnAlertRecipientsPersistence } from './infrastructure/persistence/matrix-return-alert-recipients.persistence';
import { PrismaReturnDashboardAlertPersistence } from './infrastructure/persistence/prisma-return-dashboard-alert.persistence';
import { RecordZoneMarksHandler } from './application/commands/record-zone-marks.handler';
import { ListZoneMarksHandler } from './application/queries/list-zone-marks.handler';
import { ReturnZoneMarkRepositoryPort } from './application/ports/return-zone-mark-repository.port';
import { PrismaReturnZoneMarkPersistence } from './infrastructure/persistence/prisma-return-zone-mark.persistence';
import { DepositReviewService } from './application/services/deposit-review.service';
import { GetDepositReviewHandler } from './application/queries/get-deposit-review.handler';
import { CompleteDepositReviewHandler } from './application/commands/complete-deposit-review.handler';
import { RegisterManualDeductionHandler } from './application/commands/register-manual-deduction.handler';
import { GetResponsibilityTemplateHandler } from './application/queries/get-responsibility-template.handler';

/**
 * Módulo Devolución (DEV-01..10). Integra Rentals (RentalRepositoryPort: lectura y transición del alquiler),
 * Fleet (FleetVehicleRepositoryPort: estado del vehículo al cerrar), Audit y Outbox. PrismaModule (global)
 * aporta TransactionManagerPort y ClockPort; IdempotencyModule (global) el interceptor.
 * TemplatesModule provee el catálogo unificado de plantillas (PROP-015b / Admin -> Plantillas).
 */
@Module({
  imports: [UsersModule, AuthorizationModule, AuditModule, OutboxModule, RentalsModule, FleetModule, TemplatesModule, SyncConflictsModule],
  controllers: [ReturnsController, ReturnEvidenceController],
  providers: [
    ReturnAccessService,
    CreateReturnHandler,
    ReceiveProvisionalHandler,
    RegisterReturnAlcoholTestHandler,
    ResolveAlcoholEscalationHandler,
    CompleteInspectionHandler,
    AssessDamageHandler,
    ChargeImmobilizationHandler,
    RegisterReturnLateChargeHandler,
    RegisterReturnFuelPenaltyHandler,
    CloseFinancialHandler,
    CloseReturnHandler,
    RecordMechanicReportHandler,
    RecordHolderNotificationHandler,
    EscalateLegalHandler,
    RecordZoneMarksHandler,
    ListZoneMarksHandler,
    RequestReturnEvidenceUploadSessionHandler,
    RecordReturnEvidenceHandler,
    DeleteReturnEvidenceHandler,
    ReturnEvidenceRemovalService,
    GetReturnHandler,
    GetCosmeticTariffHandler,
    ListReturnsHandler,
    ListReturnEvidenceHandler,
    GetResponsibilityTemplateHandler,
    DepositReviewService,
    GetDepositReviewHandler,
    CompleteDepositReviewHandler,
    RegisterManualDeductionHandler,
    GenerateDueReturnRemindersHandler,
    RegisterReturnReminderHandler,
    ListReturnRemindersHandler,
    ListReturnAlertsHandler,
    ReturnReminderScheduler,
    PublishReturnDashboardAlertsHandler,
    ReturnAlertScheduler,
    PrismaReturnDamagePersistence,
    PrismaImmobilizationChargePersistence,
    PrismaReturnEvidencePersistence,
    { provide: ReturnRepositoryPort, useClass: PrismaReturnRepository },
    // DEV-05 / PD-07: marcas por zona persistidas.
    { provide: ReturnZoneMarkRepositoryPort, useClass: PrismaReturnZoneMarkPersistence },
    // Sin bucket de GCS en desarrollo: LOCAL_STORAGE_ENABLED=true usa disco local (/dev-storage).
    {
      provide: ReturnEvidenceStoragePort,
      useClass: isLocalDevStorageEnabled() ? LocalReturnEvidenceService : GcsReturnEvidenceService,
    },
    { provide: ReturnCustomerRiskPort, useClass: PrismaReturnCustomerRiskPersistence },
    { provide: ReturnDepositSettlementPort, useClass: PrismaReturnDepositSettlementPersistence },
    // DEV-09: incidencias ABIERTAS reales (tabla `incidents`, modulo Incidencias) bloquean close-financial y close.
    { provide: ReturnOpenIncidentsPort, useClass: PrismaReturnOpenIncidentsPersistence },
    // BR-DEV-004 (DEC-DEV-REMINDER-001): recordatorio 3 h antes, envío manual-asistido.
    { provide: ReturnReminderRepositoryPort, useClass: PrismaReturnReminderPersistence },
    // BR-DEV-001 / BR-DEV-011: alertas de garantía 24 h e inmovilización > 24 h (solo alerta).
    { provide: ReturnAlertRepositoryPort, useClass: PrismaReturnAlertPersistence },
    // DEC-DEVREM-002: proyección de la alerta de garantía de 24 h al tablero de Finanzas (dashboard_items).
    { provide: ReturnDashboardAlertPort, useClass: PrismaReturnDashboardAlertPersistence },
    { provide: ReturnFuelReadingsPort, useClass: PrismaReturnFuelReadingsPersistence },
    { provide: ReturnBellNotificationPort, useClass: PrismaReturnBellNotificationPersistence },
    { provide: ReturnAlertRecipientsPort, useClass: MatrixReturnAlertRecipientsPersistence },
    // DEC-DEV-COMMITMENT-001: libera el compromiso RENTAL del vehículo al cerrar la devolución.
    { provide: ReturnVehicleCommitmentPort, useClass: PrismaReturnVehicleCommitmentPersistence },
  ],
  exports: [ReturnEvidenceRemovalService],
})
export class ReturnsModule {}
