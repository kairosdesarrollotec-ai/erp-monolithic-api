import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { FirebaseAuthGuard } from './modules/users/infrastructure/auth/firebase-auth.guard';
import { UserActivityInterceptor } from './modules/audit/infrastructure/interceptors/user-activity.interceptor';
import { HealthModule } from './modules/health/health.module';
import { AuditModule } from './modules/audit/audit.module';
import { UsersModule } from './modules/users/users.module';
import { ReservationsModule } from './modules/reservations/reservations.module';
import { InquiriesModule } from './modules/inquiries/inquiries.module';
import { CustomersModule } from './modules/customers/customers.module';
import { FleetModule } from './modules/fleet/fleet.module';
import { RentalsModule } from './modules/rentals/rentals.module';
import { ReturnsModule } from './modules/returns/returns.module';
import { IncidentsModule } from './modules/incidents/incidents.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { RecruitmentModule } from './modules/recruitment/recruitment.module';
import { HrAdministrationModule } from './modules/hr-administration/hr-administration.module';
import { AdminModule } from './modules/admin/admin.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuthorizationModule } from './modules/authorization/authorization.module';
import { ReportingModule } from './modules/reporting/reporting.module';
import { SearchModule } from './modules/search/search.module';
import { PrismaModule } from './common/persistence/prisma.module';
import { RetentionModule } from './modules/retention/retention.module';
import { EvidenceModule } from './modules/evidence/evidence.module';
import { SyncConflictsModule } from './modules/sync-conflicts/sync-conflicts.module';
import { IdempotencyModule } from './common/http/idempotency.module';
import { UploadRulesModule } from './common/http/upload-rules.module';
import { DevStorageModule } from './common/storage/dev-storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // F8 — rate limiting global (OWASP A04/A05, TDD-00 §8.1):
    // - ttl: ventana de 60 segundos.
    // - limit: 120 peticiones por IP por ventana (endpoints autenticados).
    // El endpoint público POST /audit/login-attempts sobreescribe con @Throttle({ default: { limit: 10, ttl: 60000 } }).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    PrismaModule,
    IdempotencyModule,
    UploadRulesModule,
    DevStorageModule,
    HealthModule,
    AuditModule,
    UsersModule,
    AuthorizationModule,
    ReservationsModule,
    InquiriesModule,
    CustomersModule,
    FleetModule,
    RentalsModule,
    ReturnsModule,
    IncidentsModule,
    ExpensesModule,
    PaymentsModule,
    RecruitmentModule,
    HrAdministrationModule,
    TemplatesModule,
    AdminModule,
    NotificationsModule,
    ReportingModule,
    SearchModule,
    RetentionModule,
    SyncConflictsModule,
    EvidenceModule,
  ],
  providers: [
    // Guard global de throttling: aplica a todos los endpoints.
    // Los endpoints que requieren un límite distinto usan @Throttle({ default: { limit, ttl } }).
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Guard global de autenticación Firebase (ADM-02): aplica a todos los endpoints excepto
    // los marcados con @Public() (/health y POST /audit/login-attempts).
    { provide: APP_GUARD, useClass: FirebaseAuthGuard },
    // Interceptor global de sesiones y actividad de usuarios desde el servidor (Fase 2, punto 5.1).
    { provide: APP_INTERCEPTOR, useClass: UserActivityInterceptor },
  ],
})
export class AppModule {}
