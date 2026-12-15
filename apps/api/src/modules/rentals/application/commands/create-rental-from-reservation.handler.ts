import { ConflictException, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { assertReservationWithinGuarantee } from '../../../reservations/domain/reservation-guarantee';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { toLimaDateString } from '../../../../common/time/lima-time';
import { CustomerBlockedError, ReservationStartDatePassedError, ReservationStartNotReachedError } from '../../domain/rental-errors';
import { VehicleOperationalAvailabilityService } from '../../../fleet/application/services/vehicle-operational-availability.service';
import { CreateRentalFromReservationCommand } from './create-rental-from-reservation.command';

/**
 * RES-05 / ALQ-01 / RES-08 (UC-RES-005, BR-RES-002) - Crear Alquiler a partir
 * de una Reserva confirmada ("se presento" en el protocolo de no-show).
 * TDD-RES-001.md / TDD-03-alquiler.md seccion 8.2
 *
 * En UNA transaccion: (1) la reserva pasa CONFIRMED -> CONVERTED con un
 * `updateMany` atomico (scope completo + estado CONFIRMED en el where; si otra
 * operacion se adelanto, 409), (2) se crea el alquiler, (3) el
 * `vehicle_commitment` de la reserva se RE-ASIGNA al alquiler (RESERVATION ->
 * RENTAL, sigue CONSOLIDATED): el modulo de alquileres no crea compromisos
 * propios, y liberar el de la reserva dejaria el vehiculo libre durante el
 * alquiler. Al ser una reserva CONVERTED terminal, la regla compartida de
 * solape (common/persistence/vehicle-overlap.ts) ya no la cuenta, asi que no
 * hay doble conflicto consigo misma (ver DEC-RES-CONVERT-001). (4) auditoria
 * de reserva + alquiler y eventos outbox `ReservationConverted` /
 * `RentalCreatedFromReservation.v1`.
 *
 * Fecha (22-oct-2026, decision 3): solo se puede iniciar el dia pactado (hora de Lima).
 *
 * Idempotente: reintentar sobre una reserva ya CONVERTED devuelve el alquiler
 * existente en vez de fallar. El monto pagado NO se toca aqui: sigue
 * trasladandose a la garantia en formalize-contract (P0-03 opcion a,
 * reservation-credit.ts acepta CONFIRMED y CONVERTED).
 */
@Injectable()
export class CreateRentalFromReservationHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly clock: ClockPort,
    private readonly availabilityService: VehicleOperationalAvailabilityService,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(command: CreateRentalFromReservationCommand): Promise<RentalRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'CREATE', { companyId: context.companyId, branchId: context.branchId });

    const reservation = await this.rentals.findReservationById(command.reservationId);
    if (
      !reservation ||
      reservation.organizationId !== context.organizationId ||
      reservation.operatingCompanyId !== context.companyId ||
      reservation.branchId !== context.branchId
    ) {
      throw new NotFoundException({
        code: 'RESERVATION_NOT_FOUND',
        detail: 'La reserva indicada no existe en esta empresa y sede.',
      });
    }

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
    };

    if (reservation.status === 'CONVERTED') {
      const existing = await this.rentals.findByReservationId(reservation.id, scope);
      if (existing) return existing;
    }

    if (reservation.status !== 'CONFIRMED') {
      throw new ConflictException({
        code: 'RESERVATION_NOT_CONFIRMED',
        detail: `No se puede iniciar el alquiler: la reserva se encuentra en estado ${reservation.status} (debe estar CONFIRMED).`,
      });
    }

    // Decisiones 29-oct #3: un cliente ROJO no se atiende en ningun proceso; la reserva ya existente no se cancela sola,
    // pero no puede convertirse en alquiler.
    const customer = await this.rentals.findCustomerById(reservation.customerId);
    if (customer?.status === 'ROJO') {
      throw new CustomerBlockedError();
    }

    // Russbel 22-oct-2026 (decision 3): Reserva -> Alquiler solo en la fecha pactada, segun el calendario de Lima.
    // Antes del dia -> 422 RESERVATION_START_NOT_REACHED; despues -> 422 RESERVATION_START_DATE_PASSED (protocolo de
    // no-show por Gerencia: cancelar con CANCEL_NO_SHOW), salvo que se provea lateArrivalReason (B2).
    const startDate = toLimaDateString(reservation.startAt);
    const today = toLimaDateString(this.clock.now());
    if (today < startDate) {
      throw new ReservationStartNotReachedError(startDate);
    }

    const isLate = today > startDate;
    let realStartAt = reservation.startAt;
    let realExpectedEndAt = reservation.endAt;

    if (isLate) {
      if (!command.lateArrivalReason || command.lateArrivalReason.trim().length < 5) {
        throw new ReservationStartDatePassedError(startDate);
      }
      realStartAt = this.clock.now();
      const originalDurationMs = reservation.endAt.getTime() - reservation.startAt.getTime();
      realExpectedEndAt =
        reservation.endAt.getTime() > realStartAt.getTime()
          ? reservation.endAt
          : new Date(realStartAt.getTime() + originalDurationMs);

      const hasOverlap = await this.rentals.findVehicleCommitmentOverlap(
        reservation.vehicleId,
        context.organizationId,
        'RESERVATION',
        reservation.id,
        realStartAt,
        realExpectedEndAt,
      );
      if (hasOverlap) {
        throw new ConflictException({
          code: 'VEHICLE_NOT_AVAILABLE',
          detail: 'El vehículo tiene un conflicto de disponibilidad o reserva en el nuevo rango de fechas por llegada tardía.',
        });
      }
    }

    // Decision 2 (22-oct-2026): validacion defensiva del tope de garantia tambien al convertir a alquiler.
    const [vehicle, creditSource] = await Promise.all([
      this.rentals.findVehicleById(reservation.vehicleId),
      this.rentals.findReservationCreditSource(reservation.id),
    ]);
    if (creditSource) {
      assertReservationWithinGuarantee(creditSource.amount, vehicle?.depositMinimum);
    }

    // Regla: Bloqueo de vehículo por pendientes operativos o incidentes graves
    const opCheck = await this.availabilityService.checkAvailability(reservation.vehicleId);
    if (!opCheck.available) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
        detail: opCheck.primaryMessage,
        data: {
          vehicleId: reservation.vehicleId,
          blockingReasons: opCheck.blockingReasons,
          incidentId: opCheck.blockingIncidentId,
        },
      });
    }

    const createdByName = this.nameResolver ? await this.nameResolver.resolveName(command.firebaseUid) : null;

    return this.transactionManager.run(async (tx) => {
      const converted = await this.rentals.markReservationConverted(reservation.id, scope, tx);
      if (!converted) {
        throw new ConflictException({
          code: 'RESERVATION_NOT_CONFIRMED',
          detail: 'No se puede iniciar el alquiler: la reserva cambio de estado mientras se procesaba (debe estar CONFIRMED).',
        });
      }

      const created = await this.rentals.create(
        {
          organizationId: context.organizationId,
          operatingCompanyId: context.companyId,
          branchId: context.branchId,
          customerId: reservation.customerId,
          vehicleId: reservation.vehicleId,
          reservationId: reservation.id,
          planCode: command.planCode ?? 'NORMAL',
          startAt: realStartAt,
          expectedEndAt: realExpectedEndAt,
          createdBy: command.firebaseUid,
          createdByName,
        },
        tx,
      );

      const movedCommitments = isLate
        ? await this.rentals.transferReservationCommitmentToRental(
            reservation.id,
            created.id,
            tx,
            { startsAt: realStartAt, endsAt: realExpectedEndAt },
          )
        : await this.rentals.transferReservationCommitmentToRental(
            reservation.id,
            created.id,
            tx,
          );

      const reusedDocuments = this.rentals.copyReservationCustomerDocumentsToRental
        ? await this.rentals.copyReservationCustomerDocumentsToRental(reservation.id, created.id, tx)
        : 0;

      await this.auditRepository.recordReservationEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          reservationId: reservation.id,
          action: 'RESERVATION_CONVERTED',
          changes: {
            rentalId: created.id,
            vehicleId: reservation.vehicleId,
            commitmentsTransferred: movedCommitments,
            ...(isLate ? { lateArrivalReason: command.lateArrivalReason } : {}),
          },
        },
        tx,
      );

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: created.id,
          action: 'RENTAL_CREATED_FROM_RESERVATION',
          changes: {
            reservationId: reservation.id,
            status: created.status,
            customerId: created.customerId,
            vehicleId: created.vehicleId,
            reusedDocuments,
            ...(isLate ? { lateArrivalReason: command.lateArrivalReason } : {}),
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'Reservation',
          aggregateId: reservation.id,
          eventType: 'ReservationConverted',
          payload: {
            reservationId: reservation.id,
            rentalId: created.id,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
            vehicleId: reservation.vehicleId,
            convertedBy: command.firebaseUid,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: created.id,
          eventType: 'RentalCreatedFromReservation.v1',
          payload: {
            rentalId: created.id,
            reservationId: reservation.id,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
            status: created.status,
            createdAt: created.createdAt.toISOString(),
          },
        },
        tx,
      );

      return created;
    });
  }
}
