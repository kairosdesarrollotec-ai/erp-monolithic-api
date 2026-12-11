import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import {
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from '../../../audit/application/services/user-actor-name-resolver.service';
import { FleetAccessService } from '../services/fleet-access.service';
import { SubsanateOperationalObservationCommand } from './subsanate-operational-observation.command';

export interface SubsanateOperationalObservationResult {
  id: string;
  vehicleId: string;
  formatType: string;
  observationStatus: string | null;
  subsanacionAction: string | null;
  subsanatedBy: string | null;
  subsanatedByEmail: string | null;
  subsanatedByName: string | null;
  subsanatedAt: Date | null;
}

@Injectable()
export class SubsanateOperationalObservationHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
    private readonly audit: AuditEventRepositoryPort,
    @Optional() private readonly actorNameResolver?: UserActorNameResolverService,
  ) {}

  async execute(command: SubsanateOperationalObservationCommand): Promise<SubsanateOperationalObservationResult> {
    const { scope } = await this.access.authorize(
      {
        firebaseUid: command.firebaseUid,
        companyId: command.companyId,
        branchId: command.branchId,
      },
      'SUBSANATE_OPERATIONAL_OBSERVATION',
    );

    const record = await this.prisma.vehicleOperationalRecord.findFirst({
      where: {
        id: command.recordId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });

    if (!record) {
      throw new NotFoundException({
        code: 'RECORD_NOT_FOUND',
        detail: 'Ficha operativa no encontrada.',
      });
    }

    if (record.formatType !== 'FORMATO_05_RIO') {
      throw new BadRequestException({
        code: 'INVALID_FORMAT_FOR_SUBSANACION',
        detail: 'Solo las fichas de Formato 05 (RIO) admiten subsanación de observaciones.',
      });
    }

    if (record.observationStatus === 'SUBSANADA') {
      throw new BadRequestException({
        code: 'OBSERVATION_ALREADY_SUBSANATED',
        detail: 'La observación ya ha sido subsanada.',
      });
    }

    if (record.observationStatus !== 'PENDIENTE') {
      throw new BadRequestException({
        code: 'NO_PENDING_OBSERVATION',
        detail: 'La ficha no tiene una observación pendiente de subsanar.',
      });
    }

    if (!command.subsanacionAction?.trim()) {
      throw new BadRequestException({
        code: 'SUBSANACION_ACTION_REQUIRED',
        detail: 'La acción de subsanación es obligatoria.',
      });
    }

    const now = this.clock.now();
    const subsanacionAction = command.subsanacionAction.trim();

    // No confiar en el actorName enviado por el navegador: resolver siempre desde command.firebaseUid
    let actorEmail: string | null = null;
    let actorDisplayName: string | null = null;
    if (this.actorNameResolver) {
      const resolved = await this.actorNameResolver.resolveActor(
        command.firebaseUid,
        scope.operatingCompanyId,
      );
      actorEmail = resolved?.correo ?? null;
      actorDisplayName = resolved?.nombre ?? null;
    } else if (typeof this.prisma.employee?.findFirst === 'function') {
      const employee = await this.prisma.employee.findFirst({
        where: {
          firebaseUid: command.firebaseUid,
          operatingCompanyId: scope.operatingCompanyId,
        },
        select: { fullName: true, email: true },
      });
      actorEmail = employee?.email?.trim() || null;
      actorDisplayName = employee?.fullName?.trim() || actorEmail || null;
    }
    const finalActorName = actorDisplayName || actorEmail || UNKNOWN_ACTOR_LABEL;

    const updated = await this.prisma.vehicleOperationalRecord.update({
      where: { id: record.id },
      data: {
        observationStatus: 'SUBSANADA',
        subsanacionAction,
        subsanatedBy: command.firebaseUid,
        subsanatedByName: finalActorName,
        subsanatedAt: now,
      },
    });

    await this.audit.recordFleetEvent({
      organizationId: scope.organizationId,
      actorUserId: command.firebaseUid,
      vehicleId: record.vehicleId,
      action: 'OPERATIONAL_OBSERVATION_SUBSANATED',
      changes: {
        detail: subsanacionAction
          ? `Observación de Formato 05 (RIO) subsanada · ${subsanacionAction}`
          : 'Observación de Formato 05 (RIO) subsanada',
        subsanacionAction,
        subsanatedByEmail: actorEmail,
        subsanatedByName: finalActorName,
        subsanatedAt: now.toISOString(),
      },
    });

    return {
      id: updated.id,
      vehicleId: updated.vehicleId,
      formatType: updated.formatType,
      observationStatus: updated.observationStatus,
      subsanacionAction: updated.subsanacionAction,
      subsanatedBy: updated.subsanatedBy,
      subsanatedByEmail: actorEmail,
      subsanatedByName: finalActorName,
      subsanatedAt: updated.subsanatedAt,
    };
  }
}
