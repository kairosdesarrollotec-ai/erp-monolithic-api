import { Module } from '@nestjs/common';
import { InquiriesController } from './presentation/http/inquiries.controller';
import { DestinationsController } from './presentation/http/destinations.controller';
import { ListDestinationsHandler } from './application/queries/list-destinations.handler';
import { RegisterInquiryHandler } from './application/commands/register-inquiry.handler';
import { UpdateInquiryHandler } from './application/commands/update-inquiry.handler';
import { CreateQuickInquiryHandler } from './application/commands/create-quick-inquiry.handler';
import { CompleteQuickInquiryHandler } from './application/commands/complete-quick-inquiry.handler';
import { QuoteHandler } from './application/commands/quote.handler';
import { CloseInquiryHandler } from './application/commands/close-inquiry.handler';
import { ConvertToReservationHandler } from './application/commands/convert-to-reservation.handler';
import { ConvertToRentalHandler } from './application/commands/convert-to-rental.handler';
import { AutoCloseStaleInquiriesHandler } from './application/commands/auto-close-stale-inquiries.handler';
import { InquiryAutoCloseScheduler } from './infrastructure/scheduling/inquiry-auto-close.scheduler';
import { GetInquiryHandler } from './application/queries/get-inquiry.handler';
import { ListInquiriesHandler } from './application/queries/list-inquiries.handler';
import { InquiryRepositoryPort } from './application/ports/inquiry-repository.port';
import { FleetAvailabilityPort } from './application/ports/fleet-availability.port';
import {
  PROVISIONAL_QUOTING_POLICY,
  ProvisionalQuotingGuard,
  provisionalQuotingPolicyFromEnv,
} from './application/services/provisional-quoting.guard';
import { PrismaInquiryRepository } from './infrastructure/persistence/prisma-inquiry.repository';
import { PrismaFleetAvailabilityAdapter } from './infrastructure/fleet/prisma-fleet-availability.adapter';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { ReservationsModule } from '../reservations/reservations.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ParametersModule } from '../parameters/parameters.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { RentalsModule } from '../rentals/rentals.module';
import { FleetModule } from '../fleet/fleet.module';

/**
 * HU-26 (Consulta, CON-01..CON-04).
 * - UsersModule: WorkContextAuthorizationService (contexto empresa/sede).
 * - AuthorizationModule: MatrixAuthorizationService (enforcement versionado ADM-02).
 * - ReservationsModule: ReservationRepositoryPort, para crear la Reserva
 *   dentro de la misma transaccion de la conversion (caso de uso unico).
 * - RentalsModule: RentalRepositoryPort + RentalCreationGuard, para crear el
 *   Alquiler dentro de la misma transaccion de convert-to-rental.
 * - PrismaModule/IdempotencyModule (@Global): TransactionManagerPort,
 *   ClockPort, IdempotencyInterceptor.
 * - FleetAvailabilityPort: PrismaFleetAvailabilityAdapter (productionReady=true),
 *   tambien fuente del precio de cotizacion (Vehicle.dailyRate) desde oct
 *   2026 - RateCardPort/rate_card_versions queda sin uso (ver
 *   quote.handler.ts y fleet-availability.port.ts).
 * - ProvisionalQuotingGuard queda como salvaguarda: si el adaptador de
 *   Flota es productionReady, el assert pasa y cotizar funciona en
 *   produccion sin variable de entorno.
 */
@Module({
  imports: [UsersModule, AuditModule, ReservationsModule, OutboxModule, ParametersModule, AuthorizationModule, RentalsModule, FleetModule],
  controllers: [InquiriesController, DestinationsController],
  providers: [
    ListDestinationsHandler,
    RegisterInquiryHandler,
    UpdateInquiryHandler,
    CreateQuickInquiryHandler,
    CompleteQuickInquiryHandler,
    QuoteHandler,
    CloseInquiryHandler,
    AutoCloseStaleInquiriesHandler,
    InquiryAutoCloseScheduler,
    ConvertToReservationHandler,
    ConvertToRentalHandler,
    GetInquiryHandler,
    ListInquiriesHandler,
    ProvisionalQuotingGuard,
    { provide: InquiryRepositoryPort, useClass: PrismaInquiryRepository },
    { provide: FleetAvailabilityPort, useClass: PrismaFleetAvailabilityAdapter },
    { provide: PROVISIONAL_QUOTING_POLICY, useFactory: () => provisionalQuotingPolicyFromEnv(process.env) },
  ],
})
export class InquiriesModule {}
