import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { parseBusinessInstant } from '../../../../common/time/lima-time';
import { ListVehiclesQuery } from './list-vehicles.query';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { FleetVehicleWithAvailability } from '../../domain/vehicle';
import { VehicleOperationalAvailabilityService } from '../services/vehicle-operational-availability.service';
import { VehicleDocumentStatusService } from '../services/vehicle-document-status.service';

/**
 * availableFrom/availableTo: ambos o ninguno, ISO 8601 (date o date-time),
 * from < to. Una fecha sin hora (YYYY-MM-DD) se interpreta como 00:00 America/Lima (DEC-TZ-LIMA-001); el fin es
 * exclusivo ([from, to)).
 */
export function parseAvailabilityWindow(
  availableFrom?: string,
  availableTo?: string,
): { from: Date; to: Date } | null {
  if (availableFrom === undefined && availableTo === undefined) return null;
  if (availableFrom === undefined || availableTo === undefined) {
    throw new BadRequestException({
      code: 'INVALID_AVAILABILITY_WINDOW',
      detail: 'Debes enviar availableFrom y availableTo juntos para consultar disponibilidad por fechas.',
    });
  }
  const from = parseBusinessInstant(availableFrom);
  const to = parseBusinessInstant(availableTo);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new BadRequestException({
      code: 'INVALID_AVAILABILITY_WINDOW',
      detail: 'availableFrom y availableTo deben ser fechas ISO 8601 válidas.',
    });
  }
  if (from.getTime() >= to.getTime()) {
    throw new BadRequestException({
      code: 'INVALID_AVAILABILITY_WINDOW',
      detail: 'availableFrom debe ser anterior a availableTo.',
    });
  }
  return { from, to };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

@Injectable()
export class ListVehiclesHandler {
  constructor(
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly access: FleetAccessService,
    @Optional() private readonly operationalAvailability?: VehicleOperationalAvailabilityService,
    /** 18-dic-2026 (#64/#8): resumen `documentsStatus` (AL_DIA | POR_VENCER | VENCIDO | INCOMPLETO) por vehículo. */
    @Optional() private readonly documentStatus?: VehicleDocumentStatusService,
  ) {}

  async execute(query: ListVehiclesQuery): Promise<{ items: FleetVehicleWithAvailability[]; total: number }> {
    const window = parseAvailabilityWindow(query.availableFrom, query.availableTo);

    const { context } = await this.access.authorize(
      { firebaseUid: query.firebaseUid, companyId: query.companyId, branchId: query.branchId },
      'READ',
      { targetBranchId: query.filterBranchId },
    );

    const result = await this.vehicles.list({
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: query.filterBranchId,
      status: query.status,
      transmission: query.transmission,
      search: query.search?.trim(),
      limit: Math.min(Math.max(query.limit, 1), 100),
      offset: Math.max(query.offset, 0),
    });

    let opChecksMap = new Map<string, { available: boolean; blockingReasons: string[]; warnings: string[]; primaryMessage?: string; blockingIncidentId?: string }>();
    if (this.operationalAvailability && result.items.length > 0) {
      if (typeof this.operationalAvailability.checkAvailabilityBatch === 'function') {
        opChecksMap = await this.operationalAvailability.checkAvailabilityBatch(result.items.map((v) => v.id));
      } else {
        const checks = await Promise.all(result.items.map((v) => this.operationalAvailability!.checkAvailability(v.id)));
        result.items.forEach((v, i) => opChecksMap.set(v.id, checks[i]));
      }
    }

    let fiviMap = new Map<string, { fiviDueAt: string | null; fiviStatus: 'AL_DIA' | 'VENCE_HOY' | 'VENCIDO' | 'SIN_REGISTRO' }>();
    if (this.operationalAvailability && result.items.length > 0 && typeof this.operationalAvailability.getFiviStatusBatch === 'function') {
      fiviMap = await this.operationalAvailability.getFiviStatusBatch(result.items.map((v) => v.id));
    }
    const documentsByVehicle = this.documentStatus
      ? await this.documentStatus.summaryByVehicle(result.items.map((v) => v.id))
      : undefined;

    const defaultCheck = {
      available: true,
      blockingReasons: [] as string[],
      warnings: [] as string[],
      primaryMessage: undefined,
      blockingIncidentId: undefined,
    };

    if (!window) {
      return {
        total: result.total,
        items: result.items.map((v) => {
          const op = opChecksMap.get(v.id) ?? defaultCheck;
          return {
            ...v,
            operationalAvailable: op.available,
            operationalBlockReason: op.available ? null : (op.primaryMessage ?? null),
            blockingIncidentId: op.blockingIncidentId,
            ...(fiviMap.has(v.id) ? fiviMap.get(v.id) : {}),
            ...(documentsByVehicle ? { documentsStatus: documentsByVehicle.get(v.id) ?? 'INCOMPLETO' } : {}),
          };
        }),
      };
    }

    // Una query por fuente para toda la pagina (sin N+1).
    const conflicts = await this.vehicles.findConflicts(
      result.items.map((v) => v.id),
      window.from,
      window.to,
      // Fecha sin hora (cotizacion): la hora y el margen de preparacion se validan al reservar.
      { quoteByDate: query.availableFrom !== undefined && DATE_ONLY.test(query.availableFrom) },
    );
    return {
      total: result.total,
      items: result.items.map((v) => {
        const c = conflicts.get(v.id);
        const op = opChecksMap.get(v.id) ?? defaultCheck;
        const isAvailable = !c && op.available;
        const reason = !op.available
          ? op.primaryMessage
          : c
            ? undefined
            : undefined;

        return {
          ...v,
          operationalAvailable: op.available,
          operationalBlockReason: op.available ? null : (op.primaryMessage ?? null),
          blockingIncidentId: op.blockingIncidentId,
          ...(fiviMap.has(v.id) ? fiviMap.get(v.id) : {}),
          ...(documentsByVehicle ? { documentsStatus: documentsByVehicle.get(v.id) ?? 'INCOMPLETO' } : {}),
          availability: {
            available: isAvailable,
            ...(c ? { conflictFrom: c.from, conflictTo: c.to, conflictSource: c.source } : {}),
            ...(reason ? { reason } : {}),
            ...(op.blockingIncidentId ? { blockingIncidentId: op.blockingIncidentId } : {}),
          },
        };
      }),
    };
  }
}
