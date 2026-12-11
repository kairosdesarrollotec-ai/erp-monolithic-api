import { Injectable, NotFoundException } from '@nestjs/common';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { resolveReservationCredit } from '../../domain/reservation-credit';
import { computeCompanyDriverCharge } from '../../domain/company-driver-charge';
import { isCompanyDriverVariantCode } from '../../domain/contract-variant';
import { computeRentalCosts, VehicleRates } from '../../domain/rental-file-rules';
import { resolveBillingWindow } from '../../domain/billing-window';
import { buildRentalChargeBreakdown } from '../../domain/rental-charge-breakdown';
import { GetRentalQuery } from './get-rental.query';

@Injectable()
export class GetRentalHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
  ) {}

  async execute(query: GetRentalQuery): Promise<RentalRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'READ', { companyId: context.companyId, branchId: context.branchId });

    const rental = await this.rentals.findById(query.id, {
      organizationId: context.organizationId,
      operatingCompanyId: query.companyId,
      branchId: query.branchId,
    });

    if (!rental) {
      throw new NotFoundException('Alquiler no encontrado.');
    }

    const extensions = await this.rentals.listExtensionsByRentalId(rental.id);

    // P0-03 (a): vista previa del traslado reserva -> garantia para ENTREGA-03.
    // Solo alquileres de origen Reserva; en alquiler directo queda en null.
    const reservationCredit = rental.reservationId
      ? resolveReservationCredit(await this.rentals.findReservationCreditSource(rental.reservationId))
      : null;

    // H-P1b (10-dic-2026): ventana de facturación y desglose detallado de cargos (alquiler + servicio de conductor - reserva).
    const inquiryForDays =
      !rental.reservationId && !rental.expectedEndAt && rental.inquiryId && typeof this.rentals.findInquiryForRental === 'function'
        ? await this.rentals.findInquiryForRental(rental.inquiryId, context.organizationId)
        : null;
    const billingWindow = resolveBillingWindow({
      startAt: rental.startAt,
      expectedEndAt: rental.expectedEndAt,
      estimatedDays: inquiryForDays?.quotations?.[0]?.estimatedDays ?? null,
      fallbackStartAt: rental.createdAt ?? new Date(),
    });

    const isCompanyDriver =
      isCompanyDriverVariantCode(rental.contract?.contractVariant) ||
      rental.contract?.depositRequired === false;
    const companyDriverCharge = isCompanyDriver
      ? computeCompanyDriverCharge({
          dailyRate: process.env.COMPANY_DRIVER_DAILY_RATE,
          currency: process.env.COMPANY_DRIVER_DAILY_RATE_CURRENCY,
          manualDailyRate: rental.companyDriverDailyRate,
          startAt: billingWindow.startAt,
          expectedEndAt: billingWindow.expectedEndAt,
        })
      : null;

    const persistedDriverLine = (rental.chargeLines ?? []).find((l) => l.concept === 'SERVICIO_CONDUCTOR') ?? null;
    const vehicle =
      typeof this.rentals.findVehicleById === 'function'
        ? await this.rentals.findVehicleById(rental.vehicleId)
        : null;
    const vehicleRates: VehicleRates | null = vehicle
      ? {
          dailyRate: (vehicle as any).dailyRate ?? null,
          rateNormal: (vehicle as any).rateNormal ?? null,
          ratePlus: (vehicle as any).ratePlus ?? null,
          rateLibre: (vehicle as any).rateLibre ?? null,
        }
      : null;

    let chargeBreakdown = null;
    if (vehicleRates) {
      const costs = computeRentalCosts({
        planCode: rental.planCode,
        vehicle: vehicleRates,
        startAt: billingWindow.startAt,
        expectedEndAt: billingWindow.expectedEndAt,
        airportServiceAmount: null,
        lateFee: null,
        fuelPenalty: null,
      });
      // C1 Ronda 4 + C4 (11-dic-2026):
      // 1) Si existe línea persistida SERVICIO_CONDUCTOR con subtotal > 0, se usa directamente.
      // 2) Si existe fila persistida con subtotal = 0 (alquiler directo afectado por el bug previo de setCompanyDriverDailyRate)
      //    y hay tarifa configurada, se reconstruye con companyDriverCharge.
      // 3) Si el pago de alquiler persistió breakdownLines con SERVICIO_CONDUCTOR > 0, se usa esa línea cobrada.
      // 4) Si aún no fue formalizado y hay tarifa configurada, se proyecta el cargo esperado.
      // 5) Solo se omite en alquileres antiguos formalizados antes de H-P1b (p. ej. CASA-000009) que no tienen
      //    ni línea persistida ni SERVICIO_CONDUCTOR en breakdownLines del pago.
      const rentalAlreadyFormalized =
        rental.status === 'PENDING_DELIVERY' ||
        rental.status === 'ACTIVE' ||
        rental.status === 'CLOSED';
      const paidDriverLineFromPayment = (rental.payments ?? [])
        .filter((p) => p.status !== 'VOIDED' && Array.isArray(p.breakdownLines))
        .flatMap((p) => p.breakdownLines ?? [])
        .find((l) => l.concepto === 'SERVICIO_CONDUCTOR' && Number(l.subtotal) > 0) ?? null;
      const driverForBreakdown =
        persistedDriverLine && Number(persistedDriverLine.subtotal) > 0
          ? {
              dailyRate: Number(persistedDriverLine.dailyRate),
              days: persistedDriverLine.days,
              subtotal: Number(persistedDriverLine.subtotal),
              registeredBy: persistedDriverLine.registeredBy,
              registeredAt: persistedDriverLine.registeredAt.toISOString(),
            }
          : persistedDriverLine && companyDriverCharge?.configured && Number(companyDriverCharge.total) > 0
            ? {
                dailyRate: Number(companyDriverCharge.dailyRate),
                days: companyDriverCharge.days,
                subtotal: Number(companyDriverCharge.total),
                registeredBy: persistedDriverLine.registeredBy,
                registeredAt: persistedDriverLine.registeredAt.toISOString(),
              }
            : paidDriverLineFromPayment
              ? {
                  dailyRate: Number(paidDriverLineFromPayment.dailyRate ?? companyDriverCharge?.dailyRate ?? 0),
                  days: Number(paidDriverLineFromPayment.days ?? companyDriverCharge?.days ?? 1),
                  subtotal: Number(paidDriverLineFromPayment.subtotal),
                  registeredBy: paidDriverLineFromPayment.registeredBy ?? null,
                  registeredAt: paidDriverLineFromPayment.registeredAt ?? null,
                }
              : !rentalAlreadyFormalized && companyDriverCharge?.configured && Number(companyDriverCharge.total) > 0
                ? {
                    dailyRate: Number(companyDriverCharge.dailyRate),
                    days: companyDriverCharge.days,
                    subtotal: Number(companyDriverCharge.total),
                  }
                : null;
      const creditAppliedToRent =
        isCompanyDriver && reservationCredit?.applicable ? Number(reservationCredit.amount) : 0;
      chargeBreakdown = buildRentalChargeBreakdown({
        currency: 'PEN',
        rentalDailyRate: costs.dailyRate,
        days: costs.daysCount,
        rentalSubtotal: costs.rentalTotal,
        companyDriver: driverForBreakdown,
        reservationCreditApplied: creditAppliedToRent,
      });
    }

    return {
      ...rental,
      reservationCredit,
      extensions,
      companyDriverCharge,
      ...(chargeBreakdown ? { chargeBreakdown } : {}),
    };
  }
}
