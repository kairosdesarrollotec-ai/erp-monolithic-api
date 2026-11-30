import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { RentalRecord } from '../ports/rental-repository.port';
import { toRentalRecord, RentalWithRelations } from '../../infrastructure/persistence/rental-persistence.mapper';
import { assertReopenContractingAllowed } from '../../domain/rental-step-reversion';
import { RentalVersionConflictError } from '../../domain/rental-errors';
import { assertRentalRoleAllowed } from '../policies/rental-role-policy';
import { WorkerRole } from '../../../users/domain/worker-role';
import { ReopenContractingCommand } from './reopen-contracting.command';

@Injectable()
export class ReopenContractingHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: ReopenContractingCommand): Promise<RentalRecord> {
    assertReopenContractingAllowed('PENDING_DELIVERY', command.reason);

    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'APPROVE_NOTARY_EXCEPTION', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    // Permiso exclusivo de Gerencia para reabrir contratación (SDD §11.2)
    const effectiveRoleKey = (context.roleKey ?? context.roleName ?? context.roleId) as WorkerRole;
    assertRentalRoleAllowed(effectiveRoleKey, 'APPROVE_NOTARY_EXCEPTION');

    const rental = await this.prisma.rental.findFirst({
      where: {
        id: command.rentalId,
        organizationId: context.organizationId,
        operatingCompanyId: command.companyId,
        branchId: command.branchId,
      },
      include: {
        customer: true,
        vehicle: true,
        parties: true,
        notaryEvaluation: true,
        contract: true,
        deposit: true,
        payments: true,
      },
    });

    if (!rental) {
      throw new NotFoundException('Alquiler no encontrado.');
    }

    assertReopenContractingAllowed(rental.status, command.reason);

    if (rental.version !== command.expectedVersion) {
      throw new RentalVersionConflictError();
    }

    const now = this.clock.now();
    const reasonText = command.reason.trim();

    return this.prisma.$transaction(async (tx) => {
      // 1. Anular correlativo de contrato si estaba asignado (mismo mecanismo de void-number)
      if (rental.contract?.correlativeNumber && !rental.contract.isVoided) {
        await tx.rentalContract.update({
          where: { id: rental.contract.id },
          data: {
            isVoided: true,
            voidReason: `Reapertura autorizada por Gerencia: ${reasonText}`,
            voidedBy: command.firebaseUid,
            voidedAt: now,
          },
        });

        await this.auditRepository.recordRentalEvent(
          {
            organizationId: context.organizationId,
            actorUserId: command.firebaseUid,
            rentalId: rental.id,
            action: 'CONTRACT_NUMBER_VOIDED',
            changes: {
              correlativeNumber: rental.contract.correlativeNumber,
              sequenceNumber: rental.contract.sequenceNumber,
              voidReason: `Reapertura autorizada por Gerencia: ${reasonText}`,
              authorizedBy: command.firebaseUid,
            },
          },
          tx,
        );
      }

      // 2. Resetear firma y huella en el contrato (exige nueva firma y huella) conservando pagos
      if (rental.contract) {
        await tx.rentalContract.update({
          where: { id: rental.contract.id },
          data: {
            status: 'PENDING',
            signedAt: null,
            fingerprintTaken: false,
            fingerprintMarkedBy: null,
            fingerprintMarkedAt: null,
          },
        });
      }

      // 3. Volver a CONTRACTING e indicar revalidación
      const updated = await tx.rental.update({
        where: { id: rental.id },
        data: {
          status: 'CONTRACTING',
          contractRequiresRecheck: true,
          version: { increment: 1 },
          updatedBy: command.firebaseUid,
          updatedAt: now,
        },
        include: {
          customer: true,
          vehicle: true,
          parties: true,
          notaryEvaluation: true,
          contract: true,
          deposit: true,
          payments: true,
        },
      });

      // 4. Auditoría y Outbox
      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: rental.id,
          action: 'RENTAL_CONTRACTING_REOPENED',
          changes: {
            previousStatus: rental.status,
            newStatus: 'CONTRACTING',
            reason: reasonText,
            authorizedBy: command.firebaseUid,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: rental.id,
          eventType: 'RentalContractingReopened.v1',
          payload: {
            rentalId: rental.id,
            reopenedAt: now.toISOString(),
            reason: reasonText,
            authorizedBy: command.firebaseUid,
          },
        },
        tx,
      );

      return toRentalRecord(updated as unknown as RentalWithRelations);
    });
  }
}
