import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ReturnFuelLineReadings, ReturnFuelReadingsPort } from '../../application/ports/return-fuel-readings.port';
import type { ReturnScope } from '../../application/ports/return-repository.port';

@Injectable()
export class PrismaReturnFuelReadingsPersistence extends ReturnFuelReadingsPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findLines(
    input: { vehicleId: string; rentalId: string; returnId: string; scope: ReturnScope },
    tx?: Prisma.TransactionClient,
  ): Promise<ReturnFuelLineReadings> {
    const client = tx ?? this.prisma;
    const latest = async (
      processTypes: readonly string[],
      processId: string,
    ): Promise<{ fuelLevelLines: number | null; odometerKm: number | null }> => {
      const row = await client.vehicleOperationalRecord.findFirst({
        where: {
          vehicleId: input.vehicleId,
          operatingCompanyId: input.scope.operatingCompanyId,
          formatType: 'FORMATO_06_RNC',
          processType: { in: [...processTypes] },
          processId,
        },
        orderBy: { performedAt: 'desc' },
        select: { fuelLevelLines: true, odometerKm: true },
      });
      return {
        fuelLevelLines: row?.fuelLevelLines ?? null,
        odometerKm: row?.odometerKm ?? null,
      };
    };
    const [delivery, ret] = await Promise.all([
      latest(['RENTAL', 'ENTREGA'], input.rentalId),
      latest(['RETURN', 'DEVOLUCION'], input.returnId),
    ]);
    return {
      deliveryLines: delivery.fuelLevelLines,
      returnLines: ret.fuelLevelLines,
      deliveryOdometerKm: delivery.odometerKm,
      returnOdometerKm: ret.odometerKm,
    };
  }
}
