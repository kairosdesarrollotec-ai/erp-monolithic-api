import { forwardRef, Module } from '@nestjs/common';
import { AuditController } from './presentation/http/audit.controller';
import { RecordLoginAttemptHandler } from './application/commands/record-login-attempt.handler';
import { AuditEventRepositoryPort } from './application/ports/audit-event-repository.port';
import { AuditEventQueryPort } from './application/ports/audit-event-query.port';
import { LoginFailureTrackerPort } from './application/ports/login-failure-tracker.port';
import { PrismaLoginFailureTracker } from './infrastructure/persistence/prisma-login-failure-tracker';
import { PrismaAuditEventRepository } from './infrastructure/persistence/prisma-audit-event.repository';
import { UserActorNameResolverService } from './application/services/user-actor-name-resolver.service';
import { RegisteredByAuditService } from './application/services/registered-by-audit.service';
import { UserActivityTrackerService } from './application/services/user-activity-tracker.service';
import { UserActivityInterceptor } from './infrastructure/interceptors/user-activity.interceptor';
import { GetEntityTimelineHandler } from './application/queries/get-entity-timeline.handler';
import { GetUserActivityHandler } from './application/queries/get-user-activity.handler';
import { AuthorizationModule } from '../authorization/authorization.module';
import { UsersModule } from '../users/users.module';
import { PrismaModule } from '../../common/persistence/prisma.module';
import { IdentityLookupPort } from '../admin/application/ports/identity-lookup.port';
import { FirebaseIdentityLookupAdapter } from '../admin/infrastructure/identity/firebase-identity-lookup.adapter';

@Module({
  imports: [
    AuthorizationModule,
    forwardRef(() => UsersModule),
    PrismaModule,
  ],
  controllers: [AuditController],
  providers: [
    RecordLoginAttemptHandler,
    UserActorNameResolverService,
    RegisteredByAuditService,
    UserActivityTrackerService,
    UserActivityInterceptor,
    GetEntityTimelineHandler,
    GetUserActivityHandler,
    { provide: IdentityLookupPort, useClass: FirebaseIdentityLookupAdapter },
    { provide: AuditEventRepositoryPort, useClass: PrismaAuditEventRepository },
    { provide: LoginFailureTrackerPort, useClass: PrismaLoginFailureTracker },
    { provide: AuditEventQueryPort, useExisting: AuditEventRepositoryPort },
  ],
  exports: [
    AuditEventRepositoryPort,
    AuditEventQueryPort,
    UserActorNameResolverService,
    RegisteredByAuditService,
    UserActivityTrackerService,
    UserActivityInterceptor,
    GetEntityTimelineHandler,
    GetUserActivityHandler,
  ],
})
export class AuditModule {}
