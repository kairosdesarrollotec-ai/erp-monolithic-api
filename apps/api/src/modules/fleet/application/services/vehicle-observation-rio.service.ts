import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export interface VehicleObservationRioInput {
  organizationId: string;
  operatingCompanyId: string;
  branchId: string;
  vehicleId: string;
  /** Texto de la observación o incidente. Vacío o en blanco = todo bien: no se crea nada. */
  observation: string | null | undefined;
  /** Origen de la observación (formato o paso), por ejemplo RECEPCION_DEVOLUCION. */
  sourceFormatType: string;
  /** Registro que originó la observación (devolución, alquiler, daño). Junto con el origen evita duplicados. */
  sourceRecordId: string;
  sourceZone?: string | null;
  processType?: string | null;
  processId?: string | null;
  performedBy: string;
  performedAt: Date;
}

/**
 * Ítem 69 (17-dic): toda observación o incidente del vehículo genera un registro pendiente en el RIO.
 * El texto solo se llena cuando ocurrió algo; si todo está bien queda vacío y no se crea nada.
 * Es idempotente por origen + registro + zona. Se ejecuta con el cliente de la transacción del llamador.
 */
@Injectable()
export class VehicleObservationRioService {
  async register(tx: Prisma.TransactionClient, input: VehicleObservationRioInput): Promise<{ created: boolean }> {
    const observation = input.observation?.trim() ?? '';
    if (observation.length === 0) {
      return { created: false };
    }
    const sourceZone = input.sourceZone ?? null;
    const existing = await tx.vehicleOperationalRecord.findFirst({
      where: {
        vehicleId: input.vehicleId,
        formatType: 'FORMATO_05_RIO',
        sourceFormatType: input.sourceFormatType,
        sourceRecordId: input.sourceRecordId,
        sourceZone,
      },
      select: { id: true },
    });
    if (existing) {
      return { created: false };
    }
    await tx.vehicleOperationalRecord.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        branchId: input.branchId,
        vehicleId: input.vehicleId,
        formatType: 'FORMATO_05_RIO',
        processType: input.processType ?? null,
        processId: input.processId ?? null,
        data: {
          autoCreated: true,
          sourceFormatType: input.sourceFormatType,
          sourceRecordId: input.sourceRecordId,
          sourceZone,
        },
        observations: observation,
        observationStatus: 'PENDIENTE',
        severityGrade: 'PENDIENTE_CLASIFICAR',
        sourceFormatType: input.sourceFormatType,
        sourceRecordId: input.sourceRecordId,
        sourceZone,
        performedBy: input.performedBy,
        performedAt: input.performedAt,
      },
    });
    return { created: true };
  }
}
