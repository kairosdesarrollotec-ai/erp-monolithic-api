import { Injectable, Optional } from '@nestjs/common';
import { ClockPort, SystemClock } from '../../../../common/application/ports/clock.port';
import { ReturnRecord, ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import { ReturnNotFoundError } from '../../domain/return-errors';
import { computeReturnAlerts } from '../../domain/return-alerts';
import { computeReturnLateness } from '../../domain/return-lateness';
import { ReturnFuelReadingsPort } from '../ports/return-fuel-readings.port';
import { buildFuelPenaltyBreakdown } from '../../domain/return-fuel-breakdown';
import { chargeFor } from './return-late-charge';
import { GetReturnQuery } from './get-return.query';

@Injectable()
export class GetReturnHandler {
  private readonly clock: ClockPort;

  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    @Optional() clock?: ClockPort,
    @Optional() private readonly fuelReadings?: ReturnFuelReadingsPort,
  ) {
    this.clock = clock ?? new SystemClock();
  }

  async execute(query: GetReturnQuery): Promise<ReturnRecord> {
    const { scope } = await this.access.authorize(query, 'READ');
    const found = await this.returns.findById(query.id, scope);
    if (!found) {
      throw new ReturnNotFoundError(query.id);
    }
    // Alertas operativas (garantía 24 h / inmovilización > 24 h) calculadas con el reloj.
    const now = this.clock.now();
    // O-69: desglose de la multa de combustible (líneas del RNC entrega vs devolución x precio por línea). Es informativo
    // y no bloqueante: si falla la lectura del RNC, el detalle se responde sin desglose.
    let fuelPenaltyBreakdown: ReturnRecord['fuelPenaltyBreakdown'];
    let rncReadings: {
      deliveryOdometerKm: number | null;
      deliveryFuelLines: number | null;
      returnOdometerKm: number | null;
      returnFuelLines: number | null;
    } | null = null;
    if (this.fuelReadings) {
      try {
        const readings = await this.fuelReadings.findLines(
          { vehicleId: found.vehicleId, rentalId: found.rentalId, returnId: found.id, scope },
        );
        rncReadings = {
          deliveryOdometerKm: readings.deliveryOdometerKm ?? null,
          deliveryFuelLines: readings.deliveryLines,
          returnOdometerKm: readings.returnOdometerKm ?? null,
          returnFuelLines: readings.returnLines,
        };
        fuelPenaltyBreakdown = buildFuelPenaltyBreakdown({
          manualAmount: found.fuelPenaltyAmount,
          pricePerLine: found.vehicleFuelPenaltyPerLine,
          fuelMaxLines: found.vehicleFuelMaxLines ?? null,
          deliveryLines: readings.deliveryLines,
          returnLines: readings.returnLines,
        });
      } catch {
        fuelPenaltyBreakdown = undefined;
      }
    }
    return {
      ...found,
      ...(rncReadings ?? {}),
      alerts: computeReturnAlerts(found, now),
      lateness: computeReturnLateness(found, now),
      latenessCharge: chargeFor(found, now),
      ...(fuelPenaltyBreakdown ? { fuelPenaltyBreakdown } : {}),
    };
  }
}
