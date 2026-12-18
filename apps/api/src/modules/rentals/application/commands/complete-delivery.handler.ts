import { Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { FleetVehicleRepositoryPort } from '../../../fleet/application/ports/fleet-vehicle-repository.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { RentalStateConflictError, MissingDeliveryEvidenceError, CompanyDriverRateRequiredError, AlcoholTestRequiredError, AlcoholTestUnfavorableError, ExpectedEndDateRequiredError } from '../../domain/rental-errors';
import { isCompanyDriverVariantCode } from '../../domain/contract-variant';
import { normalizeManualDailyRate } from '../../domain/company-driver-charge';
import { RentalCreationGuard } from '../services/rental-creation.guard';
import { SyncClosureGatePort } from '../../../sync-conflicts/application/ports/sync-closure-gate.port';
import { VehicleOperationalAvailabilityService } from '../../../fleet/application/services/vehicle-operational-availability.service';
import { VehicleObservationRioService } from '../../../fleet/application/services/vehicle-observation-rio.service';
import { VehicleDocumentStatusService } from '../../../fleet/application/services/vehicle-document-status.service';
import { CompleteDeliveryCommand } from './complete-delivery.command';

export const REQUIRED_DELIVERY_PHOTOS = 35;
export const REQUIRED_DELIVERY_VIDEOS = 3;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * DEC-ALQ-DRIVERRATE-002 (Respuestas 2026-10-20 #2): con conductor de la empresa la tarifa diaria es obligatoria
 * (digitada a mano en el alquiler) para terminar el proceso de alquiler -> 422 COMPANY_DRIVER_RATE_REQUIRED.
 */
function assertCompanyDriverRateDefined(rental: RentalRecord): void {
  if (isCompanyDriverVariantCode(rental.contract?.contractVariant) && !normalizeManualDailyRate(rental.companyDriverDailyRate)) {
    throw new CompanyDriverRateRequiredError();
  }
}

/**
 * A1 (hallazgo 21, P1): un alquiler formalizado no puede entregarse sin número correlativo vigente.
 * Si el contrato fue anulado o todavía no tiene correlativo asignado, bloquea con 422 CONTRACT_NUMBER_REQUIRED.
 */
function assertActiveContractNumber(rental: RentalRecord): void {
  const contract = rental.contract;
  if (!contract) {
    throw new UnprocessableEntityException({
      code: 'CONTRACT_NUMBER_REQUIRED',
      detail: 'No se puede confirmar la entrega: el alquiler no tiene un contrato formalizado con número vigente.',
      retryable: false,
    });
  }
  if (contract.isVoided) {
    throw new UnprocessableEntityException({
      code: 'CONTRACT_NUMBER_REQUIRED',
      detail: `No se puede confirmar la entrega: el número de contrato "${contract.correlativeNumber ?? ''}" fue anulado. Reemite un nuevo número de contrato antes de continuar.`,
      retryable: false,
    });
  }
  if (!contract.correlativeNumber) {
    throw new UnprocessableEntityException({
      code: 'CONTRACT_NUMBER_REQUIRED',
      detail: 'No se puede confirmar la entrega: el contrato aún no tiene un número correlativo asignado. Imprime y asigna un número de contrato antes de continuar.',
      retryable: false,
    });
  }
}

/**
 * ALQ-09 / BR-INS-003 / BR-INS-004 - Entrega formal del vehículo.
 * TDD-03-alquiler.md seccion 10.2 / 11.4
 * Valida checklist fotográfico y audiovisual completo (35 fotos + 3 videos)
 * contra evidencia REAL persistida en RentalEvidence (ver
 * RequestEvidenceUploadSessionHandler / RecordEvidenceHandler) - ya no
 * contra los contadores que enviaba el cliente en el DTO.
 * Transiciona Rental a ACTIVE y Vehículo a RENTED.
 *
 * Fechas (BR-CON-002, Consulta -> Alquiler directo): un alquiler directo se
 * crea SIN fechas; la entrega fija `startAt = ahora` y, si el alquiler viene
 * de una Consulta, `expectedEndAt = startAt + estimatedDays` de la
 * cotizacion vinculada (sin columna nueva), re-chequeando la disponibilidad
 * del vehiculo para ese periodo. Los alquileres de origen Reserva conservan
 * las fechas acordadas y no se tocan.
 *
 * BR-RES-002 (depósito de reserva → garantía de alquiler): regla confirmada el
 * 03 sep 2026 — el monto de depósito de la reserva debe trasladarse íntegro
 * como garantía del alquiler al convertir. La implementación en
 * CreateRentalFromReservationHandler queda pendiente como deuda técnica
 * documentada (TECH-DEBT-BR-RES-002; no aplica a alquileres directos ni de
 * origen Consulta como este handler).
 */
@Injectable()
export class CompleteDeliveryHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly fleetVehicles: FleetVehicleRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly evidenceRepository: RentalEvidenceRepositoryPort,
    private readonly creationGuard: RentalCreationGuard,
    private readonly clock: ClockPort,
    /**
     * TR-08 / ENTREGA-04: "Continuar" (completar entrega) solo con SYNCED confirmado por el servidor; un conflicto de
     * sincronizacion abierto bloquea con 409 SYNC_CONFLICT_PENDING. Opcional solo para los specs previos.
     */
    @Optional() private readonly syncGate?: SyncClosureGatePort,
    @Optional() private readonly availabilityService?: VehicleOperationalAvailabilityService,
    @Optional() private readonly observationRio?: VehicleObservationRioService,
    /**
     * 18-dic-2026 (#64/#8, REQ-VR-28): SOAT o revisión técnica vencidos bloquean la entrega con 422 VEHICLE_DOCUMENT_EXPIRED.
     * Un documento FALTANTE (no cargado) NO bloquea (producción aún no los tiene cargados).
     */
    @Optional() private readonly documentStatus?: VehicleDocumentStatusService,
  ) {}

  async execute(command: CompleteDeliveryCommand): Promise<RentalRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'COMPLETE_DELIVERY', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.rentals.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Alquiler no encontrado.');
    }
    if (existing.status !== 'PENDING_DELIVERY') {
      throw new RentalStateConflictError('completar entrega en', existing.status);
    }

    assertCompanyDriverRateDefined(existing);
    // Decisión 28-oct #6: sin resultado favorable del alcolímetro no se entrega el vehículo.
    if (existing.alcoholTestResult == null) throw new AlcoholTestRequiredError();
    if (existing.alcoholTestResult !== 'FAVORABLE') throw new AlcoholTestUnfavorableError(existing.alcoholTestResult);

    // TAREA 4 (Ola 2): Pago de garantía obligatorio para entrega salvo conductor de la empresa.
    const hasCompanyDriver = isCompanyDriverVariantCode(existing.contract?.contractVariant) || existing.contract?.depositRequired === false;
    if (!hasCompanyDriver && existing.contract?.depositRequired === true) {
      const deposit = existing.deposit;
      if (!deposit) {
        throw new UnprocessableEntityException({
          code: 'GUARANTEE_PAYMENT_REQUIRED',
          detail: 'La garantía es obligatoria para entregar el vehículo.',
        });
      }
      const totalAmount = Number(deposit.originalAmount);
      const credit = Number(deposit.reservationCreditAmount ?? 0);
      const diffToCollect = totalAmount - credit;
      if (diffToCollect > 0 && !deposit.payment?.amount) {
        throw new UnprocessableEntityException({
          code: 'GUARANTEE_PAYMENT_REQUIRED',
          detail: 'El cobro de la garantía es obligatorio para entregar el vehículo.',
        });
      }
    }

    await this.syncGate?.assertSynced('ENTREGA', command.id, scope);

    const evidenceCounts = await this.evidenceRepository.countByType(command.id, scope);
    const missingEvidence: string[] = [];
    if (evidenceCounts.photos < REQUIRED_DELIVERY_PHOTOS) {
      missingEvidence.push(
        `${REQUIRED_DELIVERY_PHOTOS - evidenceCounts.photos} fotos restantes (mínimo ${REQUIRED_DELIVERY_PHOTOS})`,
      );
    }
    if (evidenceCounts.videos < REQUIRED_DELIVERY_VIDEOS) {
      missingEvidence.push(
        `${REQUIRED_DELIVERY_VIDEOS - evidenceCounts.videos} videos restantes (mínimo ${REQUIRED_DELIVERY_VIDEOS})`,
      );
    }
    if (missingEvidence.length > 0) {
      throw new MissingDeliveryEvidenceError(missingEvidence);
    }

    // 18-dic-2026: SOAT / revisión técnica vencidos bloquean la entrega con un mensaje específico.
    await this.documentStatus?.assertNoExpiredBlocking(existing.vehicleId);

    // Regla: Revalidación de disponibilidad por pendientes operativos o incidentes graves antes de entrega
    if (this.availabilityService) {
      const opCheck = await this.availabilityService.checkAvailability(existing.vehicleId);
      if (!opCheck.available) {
        const hasPendingRio = opCheck.blockingReasons.some((r) => r.includes('RIO'));
        if (hasPendingRio) {
          const pendingRioItems =
            typeof this.availabilityService.listPendingRioItems === 'function'
              ? await this.availabilityService.listPendingRioItems(existing.vehicleId)
              : (opCheck.pendingRioItems ?? []);
          const plate = existing.vehiclePlate ?? opCheck.vehiclePlate ?? null;
          const brand = existing.vehicleBrand ?? opCheck.vehicleBrand ?? null;
          const model = existing.vehicleModel ?? opCheck.vehicleModel ?? null;
          const vehicleLabel = [plate, [brand, model].filter(Boolean).join(' ')].filter(Boolean).join(' — ') || existing.vehicleId;
          const itemsSummary = pendingRioItems
            .map((item) => item.observations || item.sourceItem || item.sourceZone || item.id)
            .filter(Boolean)
            .join('; ');
          const detail = itemsSummary
            ? `No se puede completar la entrega: el vehículo ${vehicleLabel} tiene ${pendingRioItems.length} observación(es) RIO pendiente(s) de subsanación (${itemsSummary}).`
            : `No se puede completar la entrega: el vehículo ${vehicleLabel} tiene observaciones RIO pendientes de subsanación.`;

          throw new UnprocessableEntityException({
            code: 'RIO_PENDING_RESOLUTION',
            detail,
            vehicle: {
              id: existing.vehicleId,
              plate,
              brand,
              model,
            },
            pendingItems: pendingRioItems,
            data: {
              vehicleId: existing.vehicleId,
              blockingReasons: opCheck.blockingReasons,
              pendingItems: pendingRioItems,
              incidentId: opCheck.blockingIncidentId,
            },
          });
        }

        throw new UnprocessableEntityException({
          code: 'VEHICLE_BLOCKED_BY_PENDING_ISSUES',
          detail: opCheck.primaryMessage,
          data: {
            vehicleId: existing.vehicleId,
            blockingReasons: opCheck.blockingReasons,
            incidentId: opCheck.blockingIncidentId,
          },
        });
      }
    }

    // A1 (hallazgo 21): validar que el contrato tenga un número correlativo vigente (no anulado ni sin asignar).
    assertActiveContractNumber(existing);

    return this.transactionManager.run(async (tx) => {
      const current = await this.rentals.findById(command.id, scope, tx);
      if (!current) {
        throw new NotFoundException('Alquiler no encontrado.');
      }
      if (current.status !== 'PENDING_DELIVERY') {
        throw new RentalStateConflictError('completar entrega en', current.status);
      }
      assertCompanyDriverRateDefined(current);
      assertActiveContractNumber(current);
      await this.syncGate?.assertSynced('ENTREGA', command.id, scope, tx);

      const deliveredAt = this.clock.now();
      let startAt: Date | undefined;
      let expectedEndAt: Date | undefined;
      if (!current.reservationId) {
        startAt = deliveredAt;
        expectedEndAt = current.expectedEndAt ?? undefined;
        if (current.inquiryId) {
          const inquiry = await this.rentals.findInquiryForRental(current.inquiryId, scope.organizationId, tx);
          const estimatedDays = inquiry?.quotations[0]?.estimatedDays;
          if (estimatedDays && estimatedDays > 0) {
            expectedEndAt = new Date(startAt.getTime() + estimatedDays * MS_PER_DAY);
          }
        }

        // Decisión 28-oct #8: la fecha de devolución prevista es obligatoria al entregar (consulta con días o fecha propia).
        if (!expectedEndAt) throw new ExpectedEndDateRequiredError();

        const vehicle = await this.rentals.findVehicleById(current.vehicleId, tx);
        if (!vehicle) {
          throw new NotFoundException('Vehículo no encontrado.');
        }
        await this.creationGuard.assertVehicleAvailable(
          vehicle,
          scope.branchId,
          this.creationGuard.resolveWindow({
            startAt,
            expectedEndAt: expectedEndAt && expectedEndAt.getTime() > startAt.getTime() ? expectedEndAt : undefined,
          }),
          tx,
        );
      }

      const updated = await this.rentals.completeDelivery(
        {
          rentalId: command.id,
          scope,
          expectedVersion: command.expectedVersion,
          updatedBy: command.firebaseUid,
          startAt,
          expectedEndAt,
        },
        tx,
      );

      // Actualizar estado del vehículo a RENTED en flota
      await this.fleetVehicles.updateStatus(
        current.vehicleId,
        {
          organizationId: context.organizationId,
          operatingCompanyId: context.companyId,
        },
        'RENTED',
      );

      // Ítem 69: la nota de la entrega solo se llena si hubo un incidente u observación; si la hay, genera su RIO.
      await this.observationRio?.register(tx, {
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
        branchId: scope.branchId,
        vehicleId: current.vehicleId,
        observation: command.notes,
        sourceFormatType: 'ENTREGA_ALQUILER',
        sourceRecordId: updated.id,
        sourceZone: 'ENTREGA',
        processType: 'RENTAL',
        processId: updated.id,
        performedBy: command.firebaseUid,
        performedAt: deliveredAt,
      });

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: updated.id,
          action: 'DELIVERY_COMPLETED',
          changes: {
            photosCount: evidenceCounts.photos,
            videosCount: evidenceCounts.videos,
            reportedPhotosCount: command.photosCount,
            reportedVideosCount: command.videosCount,
            notes: command.notes,
            newStatus: 'ACTIVE',
            vehicleStatus: 'RENTED',
            startAt: updated.startAt?.toISOString() ?? null,
            expectedEndAt: updated.expectedEndAt?.toISOString() ?? null,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: updated.id,
          eventType: 'EntregaCompletada.v1',
          payload: {
            rentalId: updated.id,
            vehicleId: current.vehicleId,
            customerId: current.customerId,
            deliveredAt: deliveredAt.toISOString(),
          },
        },
        tx,
      );

      return updated;
    });
  }
}
