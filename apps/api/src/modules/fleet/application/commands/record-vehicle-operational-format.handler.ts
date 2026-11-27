import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { FORMAT_REMINDER_CADENCE_DAYS, isValidOperationalFormat, VehicleOperationalFormatType } from '../../domain/vehicle-operational-format';
import { computeReminderDueDateLima } from '../../../../common/time/lima-time';
import { deriveOperationalRecordDetail } from '../../domain/vehicle-operational-record-detail';
import { RecordVehicleOperationalFormatCommand } from './record-vehicle-operational-format.command';

export interface VehicleOperationalRecordResult {
  id: string;
  vehicleId: string;
  formatType: string;
  processType: string | null;
  processId: string | null;
  odometerKm: number | null;
  fuelLevelLines: number | null;
  data: Record<string, unknown>;
  observations: string | null;
  /** Texto de detalle derivado (observaciones o datos del formato); null si no hay. */
  detail: string | null;
  observationStatus?: string | null;
  subsanacionAction?: string | null;
  subsanatedBy?: string | null;
  subsanatedByName?: string | null;
  subsanatedAt?: Date | null;
  performedBy: string;
  performedAt: Date;
  createdAt: Date;
  documentUrl?: string | null;
}

@Injectable()
export class RecordVehicleOperationalFormatHandler {
  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: RecordVehicleOperationalFormatCommand): Promise<VehicleOperationalRecordResult> {
    if (!isValidOperationalFormat(command.formatType)) {
      throw new BadRequestException({
        code: 'INVALID_OPERATIONAL_FORMAT',
        detail: `El formato operativo "${command.formatType}" no es válido.`,
      });
    }

    const { scope } = await this.access.authorize(
      {
        firebaseUid: command.firebaseUid,
        companyId: command.companyId,
        branchId: command.branchId,
      },
      'REGISTER_VEHICLE_OPERATIONAL_FORMAT',
    );

    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: command.vehicleId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });

    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: 'Vehículo no encontrado en la empresa.',
      });
    }

    const now = this.clock.now();
    const performedAt = command.performedAt ?? now;

    const isRio = command.formatType === 'FORMATO_05_RIO';
    const isRnc = command.formatType === 'FORMATO_06_RNC';
    const rawData = (command.data ?? {}) as Record<string, unknown>;
    const rioDesc = (typeof rawData.descripcion === 'string' && rawData.descripcion.trim()) || null;
    const finalObservations = command.observations?.trim() || rioDesc || null;

    if (isRnc) {
      let hasFuelPhoto = Boolean(
        rawData.fuelPhotoUrl ||
          rawData.fuelLevelPhotoUrl ||
          rawData.fotoCombustibleUrl ||
          rawData.fotoNivelCombustibleUrl ||
          rawData.fuelPhoto,
      );
      let hasOdometerPhoto = Boolean(
        rawData.odometerPhotoUrl || rawData.fotoOdometroUrl || rawData.odometerPhoto,
      );

      if ((!hasFuelPhoto || !hasOdometerPhoto) && command.processType === 'RENTAL' && command.processId) {
        const rentalEvidences = await this.prisma.rentalEvidence.findMany({
          where: {
            rentalId: command.processId,
            type: 'PHOTO',
            zone: { in: ['FUEL_LEVEL', 'ODOMETER'] },
          },
        });
        if (!hasFuelPhoto && rentalEvidences.some((e) => e.zone === 'FUEL_LEVEL')) {
          hasFuelPhoto = true;
        }
        if (!hasOdometerPhoto && rentalEvidences.some((e) => e.zone === 'ODOMETER')) {
          hasOdometerPhoto = true;
        }
      }

      if (!hasFuelPhoto || !hasOdometerPhoto) {
        throw new BadRequestException({
          code: 'FUEL_AND_ODOMETER_PHOTOS_REQUIRED',
          detail: 'El registro de combustible (RNC) requiere fotos obligatorias de nivel de combustible y odómetro.',
        });
      }
    }

    let observationStatus: string | null = null;
    const subsanatedBy: string | null = null;
    const subsanatedByName: string | null = null;
    const subsanatedAt: Date | null = null;
    const subsanacionAction: string | null = null;

    if (isRio && finalObservations) {
      // Propuesta A: Toda observación de Formato 05 entra siempre como PENDIENTE.
      // Se ignora cualquier valor de data.subsanacion o campo de subsanación enviado al registrar.
      // La subsanación solo se hace mediante el comando SubsanateOperationalObservation con permisos GERENCIA/PLATFORM_ADMIN.
      observationStatus = 'PENDIENTE';
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const record = await tx.vehicleOperationalRecord.create({
        data: {
          organizationId: scope.organizationId,
          operatingCompanyId: scope.operatingCompanyId,
          branchId: scope.branchId,
          vehicleId: command.vehicleId,
          formatType: command.formatType,
          processType: command.processType ?? null,
          processId: command.processId ?? null,
          odometerKm: command.odometerKm ?? null,
          fuelLevelLines: command.fuelLevelLines ?? null,
          data: (command.data ?? {}) as Prisma.InputJsonValue,
          observations: finalObservations,
          observationStatus,
          subsanatedBy,
          subsanatedByName,
          subsanatedAt,
          subsanacionAction,
          performedBy: command.performedBy,
          performedAt,
        },
      });

      // Llenar el formato cierra recordatorios pendientes o vencidos (R5)
      await tx.vehicleFormatReminder.updateMany({
        where: {
          vehicleId: command.vehicleId,
          formatType: command.formatType,
          status: { in: ['PENDING', 'OVERDUE'] },
        },
        data: {
          status: 'COMPLETED',
          completedRecordId: record.id,
          completedAt: now,
        },
      });

      // Al registrar Formato 01 (FIVI, 2 días) o 03 (FITVM, 30 días), crea el siguiente en la misma transacción
      // con vencimiento al final del día de vencimiento en hora de Lima (23:59:59.999)
      const cadenceDays = FORMAT_REMINDER_CADENCE_DAYS[command.formatType as VehicleOperationalFormatType];
      if (cadenceDays) {
        const nextDueDate = computeReminderDueDateLima(performedAt, cadenceDays);
        await tx.vehicleFormatReminder.create({
          data: {
            organizationId: scope.organizationId,
            operatingCompanyId: scope.operatingCompanyId,
            branchId: vehicle.branchId ?? scope.branchId,
            vehicleId: command.vehicleId,
            formatType: command.formatType,
            dueDate: nextDueDate,
            status: 'PENDING',
          },
        });
      }

      return record;
    });

    return {
      id: result.id,
      vehicleId: result.vehicleId,
      formatType: result.formatType,
      processType: result.processType,
      processId: result.processId,
      odometerKm: result.odometerKm,
      fuelLevelLines: result.fuelLevelLines,
      data: result.data as Record<string, unknown>,
      observations: result.observations,
      detail: deriveOperationalRecordDetail(result.formatType, result.observations, result.data as Record<string, unknown>),
      observationStatus: result.observationStatus,
      subsanacionAction: result.subsanacionAction,
      subsanatedBy: result.subsanatedBy,
      subsanatedByName: result.subsanatedByName,
      subsanatedAt: result.subsanatedAt,
      performedBy: result.performedBy,
      performedAt: result.performedAt,
      createdAt: result.createdAt,
    };
  }
}
