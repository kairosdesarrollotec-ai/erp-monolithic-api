import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { VoidContractNumberCommand } from './void-contract-number.command';

export interface VoidContractNumberResult {
  rentalId: string;
  contractId: string;
  correlativeNumber: string;
  isVoided: boolean;
  voidReason: string;
  voidedBy: string;
  voidedAt: Date;
}

@Injectable()
export class VoidContractNumberHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: VoidContractNumberCommand): Promise<VoidContractNumberResult> {
    if (!command.reason || command.reason.trim().length < 5) {
      throw new BadRequestException({
        code: 'VOID_REASON_REQUIRED',
        detail: 'El motivo de anulación del número de contrato es obligatorio y debe tener al menos 5 caracteres.',
      });
    }

    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'FORMALIZE_CONTRACT', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const rental = await this.prisma.rental.findFirst({
      where: {
        id: command.rentalId,
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
        branchId: context.branchId,
      },
      include: {
        contract: true,
      },
    });

    if (!rental || !rental.contract) {
      throw new NotFoundException('Contrato no encontrado en el alquiler.');
    }

    const contract = rental.contract;
    if (!contract.correlativeNumber) {
      throw new ConflictException({
        code: 'CONTRACT_NUMBER_NOT_ASSIGNED',
        detail: 'El contrato no tiene un número asignado para anular.',
      });
    }

    if (contract.isVoided) {
      throw new ConflictException({
        code: 'CONTRACT_ALREADY_VOIDED',
        detail: `El número de contrato "${contract.correlativeNumber}" ya fue anulado previamente.`,
      });
    }

    const now = this.clock.now();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.rentalContract.update({
        where: { id: contract.id },
        data: {
          isVoided: true,
          voidReason: command.reason.trim(),
          voidedBy: command.authorizedBy ?? command.firebaseUid,
          voidedAt: now,
        },
      });

      if (tx.contractPrintLog?.create) {
        await tx.contractPrintLog.create({
          data: {
            organizationId: context.organizationId,
            companyId: context.companyId,
            branchId: context.branchId,
            rentalId: rental.id,
            contractId: contract.id,
            correlativeNumber: contract.correlativeNumber,
            sequenceNumber: contract.sequenceNumber,
            printType: 'VOIDED',
            watermark: command.reason.trim().slice(0, 50),
            printedBy: command.authorizedBy ?? command.firebaseUid,
            printedAt: now,
          },
        });
      }

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: rental.id,
          action: 'CONTRACT_NUMBER_VOIDED',
          changes: {
            correlativeNumber: contract.correlativeNumber,
            sequenceNumber: contract.sequenceNumber,
            voidReason: command.reason.trim(),
            authorizedBy: command.authorizedBy ?? command.firebaseUid,
          },
        },
        tx,
      );

      return row;
    });

    return {
      rentalId: rental.id,
      contractId: updated.id,
      correlativeNumber: updated.correlativeNumber!,
      isVoided: updated.isVoided,
      voidReason: updated.voidReason!,
      voidedBy: updated.voidedBy!,
      voidedAt: updated.voidedAt!,
    };
  }
}
