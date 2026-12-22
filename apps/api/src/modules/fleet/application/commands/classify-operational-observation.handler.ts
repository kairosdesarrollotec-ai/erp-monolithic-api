import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { CLASSIFIABLE_SEVERITY_GRADES } from '../../domain/vehicle-operational-format';
import { FleetAccessService } from '../services/fleet-access.service';
import { ClassifyOperationalObservationCommand } from './classify-operational-observation.command';

export interface ClassifyOperationalObservationResult {
  id: string;
  vehicleId: string;
  observationStatus: string | null;
  severityGrade: string;
}

/**
 * Gerencia o el administrador de plataforma clasifica una observación pendiente del Formato 05 (RIO) como leve,
 * moderada o grave. Solo la grave (o la que aún no se clasificó) bloquea el alquiler y la reserva del vehículo.
 * Reutiliza el permiso de subsanar el RIO: lo mismo que cierra la observación decide cuánto pesa.
 */
@Injectable()
export class ClassifyOperationalObservationHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditEventRepositoryPort,
  ) {}

  async execute(command: ClassifyOperationalObservationCommand): Promise<ClassifyOperationalObservationResult> {
    const { scope } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'SUBSANATE_OPERATIONAL_OBSERVATION',
    );

    if (!(CLASSIFIABLE_SEVERITY_GRADES as readonly string[]).includes(command.severityGrade)) {
      throw new BadRequestException({
        code: 'INVALID_SEVERITY_GRADE',
        detail: 'La gravedad debe ser LEVE, MODERADA o GRAVE.',
      });
    }

    const record = await this.prisma.vehicleOperationalRecord.findFirst({
      where: { id: command.recordId, operatingCompanyId: scope.operatingCompanyId },
    });
    if (!record) {
      throw new NotFoundException({ code: 'RECORD_NOT_FOUND', detail: 'Ficha operativa no encontrada.' });
    }
    if (record.formatType !== 'FORMATO_05_RIO') {
      throw new BadRequestException({
        code: 'INVALID_FORMAT_FOR_CLASSIFICATION',
        detail: 'Solo las fichas de Formato 05 (RIO) admiten clasificar la gravedad.',
      });
    }
    if (record.observationStatus !== 'PENDIENTE') {
      throw new BadRequestException({
        code: 'NO_PENDING_OBSERVATION',
        detail: 'Solo se puede clasificar una observación pendiente de subsanar.',
      });
    }

    const previous = record.severityGrade ?? 'PENDIENTE_CLASIFICAR';
    if (previous === command.severityGrade) {
      return {
        id: record.id,
        vehicleId: record.vehicleId,
        observationStatus: record.observationStatus,
        severityGrade: previous,
      };
    }

    const updated = await this.prisma.vehicleOperationalRecord.update({
      where: { id: record.id },
      data: { severityGrade: command.severityGrade },
    });

    await this.audit.recordFleetEvent({
      organizationId: scope.organizationId,
      actorUserId: command.firebaseUid,
      vehicleId: record.vehicleId,
      action: 'OPERATIONAL_OBSERVATION_CLASSIFIED',
      changes: {
        detail: `Observación de Formato 05 (RIO) clasificada como ${command.severityGrade}`,
        previousSeverityGrade: previous,
        severityGrade: command.severityGrade,
      },
    });

    return {
      id: updated.id,
      vehicleId: updated.vehicleId,
      observationStatus: updated.observationStatus,
      severityGrade: updated.severityGrade ?? command.severityGrade,
    };
  }
}
