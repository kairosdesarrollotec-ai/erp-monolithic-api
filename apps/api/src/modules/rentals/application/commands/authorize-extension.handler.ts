import { Injectable, NotFoundException } from '@nestjs/common';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { RentalStateConflictError, VehicleUnavailableForExtensionError } from '../../domain/rental-errors';
import { computeCompanyDriverCharge } from '../../domain/company-driver-charge';
import { isCompanyDriverVariantCode } from '../../domain/contract-variant';
import { AuthorizeExtensionCommand } from './authorize-extension.command';

/**
 * UC-ALQ-006 / BR-ALQ-012 - Autorizacion de Ampliacion de Alquiler.
 * TDD-ALQ-001.md seccion 8 / 9.4.
 * Transiciona Rental de EXTENSION_PENDING a ACTIVE y actualiza expectedEndAt.
 */
@Injectable()
export class AuthorizeExtensionHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
  ) {}

  async execute(command: AuthorizeExtensionCommand): Promise<RentalRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'AUTHORIZE_EXTENSION', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.rentals.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Alquiler no encontrado.');
    }
    if (existing.status !== 'EXTENSION_PENDING') {
      throw new RentalStateConflictError('autorizar ampliacion en', existing.status);
    }

    const pendingExtension = await this.rentals.findPendingExtensionByRentalId(existing.id);
    if (!pendingExtension) {
      throw new NotFoundException('No existe una solicitud de ampliacion pendiente para este alquiler.');
    }

    // BR-ALQ-012: la ampliacion solo se autoriza si el vehiculo esta disponible
    // en la ventana extendida (sin otro compromiso de reserva/alquiler).
    const currentEnd = existing.expectedEndAt ?? pendingExtension.requestedAt;
    const hasConflict = await this.rentals.findVehicleCommitmentOverlap(
      existing.vehicleId,
      context.organizationId,
      'RENTAL',
      existing.id,
      currentEnd,
      pendingExtension.requestedEndAt,
    );
    if (hasConflict) {
      throw new VehicleUnavailableForExtensionError();
    }

    return this.transactionManager.run(async (tx) => {
      const current = await this.rentals.findById(command.id, scope, tx);
      if (!current) {
        throw new NotFoundException('Alquiler no encontrado.');
      }
      if (current.status !== 'EXTENSION_PENDING') {
        throw new RentalStateConflictError('autorizar ampliacion en', current.status);
      }

      const currentExtension = await this.rentals.findPendingExtensionByRentalId(current.id, tx);
      if (!currentExtension) {
        throw new NotFoundException('No existe una solicitud de ampliacion pendiente para este alquiler.');
      }

      const updated = await this.rentals.authorizeExtension(
        {
          rentalId: command.id,
          scope,
          expectedVersion: command.expectedVersion,
          extensionId: currentExtension.id,
          paymentId: command.paymentId,
          addendumDocumentRef: command.addendumDocumentRef,
          updatedBy: command.firebaseUid,
        },
        tx,
      );

      // H-P1b (10-dic-2026): al autorizar una ampliación, recalcula la línea SERVICIO_CONDUCTOR con los nuevos días
      // y deja el movimiento registrado en el historial de auditoría.
      const isCompanyDriver = isCompanyDriverVariantCode(updated.contract?.contractVariant);
      let driverLineRecalc: {
        previousDays: number;
        newDays: number;
        dailyRate: string;
        previousSubtotal: string;
        newSubtotal: string;
      } | null = null;
      if (isCompanyDriver) {
        const previousCharge = computeCompanyDriverCharge({
          dailyRate: process.env.COMPANY_DRIVER_DAILY_RATE,
          currency: process.env.COMPANY_DRIVER_DAILY_RATE_CURRENCY,
          manualDailyRate: current.companyDriverDailyRate,
          startAt: current.startAt,
          expectedEndAt: current.expectedEndAt,
        });
        const newCharge = computeCompanyDriverCharge({
          dailyRate: process.env.COMPANY_DRIVER_DAILY_RATE,
          currency: process.env.COMPANY_DRIVER_DAILY_RATE_CURRENCY,
          manualDailyRate: updated.companyDriverDailyRate,
          startAt: updated.startAt,
          expectedEndAt: updated.expectedEndAt ?? currentExtension.requestedEndAt,
        });
        if (newCharge.configured) {
          if (this.rentals.upsertChargeLine) {
            await this.rentals.upsertChargeLine(
              {
                rentalId: updated.id,
                concept: 'SERVICIO_CONDUCTOR',
                dailyRate: newCharge.dailyRate,
                days: newCharge.days,
                subtotal: newCharge.total,
                currency: newCharge.currency,
                registeredBy: command.firebaseUid,
                notes: `Recalculado por ampliación ${currentExtension.id}`,
              },
              tx,
            );
          }
          driverLineRecalc = {
            previousDays: previousCharge.days,
            newDays: newCharge.days,
            dailyRate: newCharge.dailyRate,
            previousSubtotal: previousCharge.total,
            newSubtotal: newCharge.total,
          };
        }
      }

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: updated.id,
          action: 'EXTENSION_AUTHORIZED',
          changes: {
            extensionId: currentExtension.id,
            newExpectedEndAt: currentExtension.requestedEndAt.toISOString(),
            newStatus: 'ACTIVE',
            ...(driverLineRecalc ? { companyDriverLineRecalculated: driverLineRecalc } : {}),
          },
        },
        tx,
      );

      if (driverLineRecalc && driverLineRecalc.newDays !== driverLineRecalc.previousDays) {
        await this.auditRepository.recordRentalEvent(
          {
            organizationId: context.organizationId,
            actorUserId: command.firebaseUid,
            rentalId: updated.id,
            action: 'COMPANY_DRIVER_LINE_RECALCULATED',
            changes: {
              reason: 'EXTENSION_AUTHORIZED',
              extensionId: currentExtension.id,
              ...driverLineRecalc,
            },
          },
          tx,
        );
      }

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: updated.id,
          eventType: 'AmpliacionAutorizada.v1',
          payload: {
            rentalId: updated.id,
            extensionId: currentExtension.id,
            newExpectedEndAt: currentExtension.requestedEndAt.toISOString(),
          },
        },
        tx,
      );

      return updated;
    });
  }
}
