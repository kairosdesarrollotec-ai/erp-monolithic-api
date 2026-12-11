import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import type { DepositScope } from '../../application/ports/deposit-repository.port';
import type {
  ListPaymentMovementsFilters,
  PaymentMovement,
  PaymentMovementSource,
} from '../../application/ports/payment-movement-repository.port';
import { PaymentMovementRepositoryPort } from '../../application/ports/payment-movement-repository.port';
import {
  formatBreakdownLinesSummary,
  type RentalChargeBreakdownLine,
} from '../../../rentals/domain/rental-charge-breakdown';
import { formatPendingChargeConcept } from '../../domain/pending-charge-rules';

const PARTY = {
  customer: { select: { fullName: true } },
  vehicle: { select: { plate: true } },
} as const;

/**
 * Lista los pagos recibidos de tres origenes (reserva, garantia, alquiler) en una sola linea de tiempo, de mas
 * reciente a mas antiguo. Solo lectura. Aislamiento por empresa (y sede si viene) en cada consulta (BR-PAG-009).
 * Cada origen trae `offset + limit` filas ordenadas y se mezclan en memoria: el volumen por sede es bajo y evita
 * una UNION cruda sobre tres tablas.
 */
@Injectable()
export class PrismaPaymentMovementRepository implements PaymentMovementRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async list(scope: DepositScope, filters: ListPaymentMovementsFilters): Promise<{ data: PaymentMovement[]; total: number }> {
    const take = filters.offset + filters.limit;
    const wants = (s: PaymentMovementSource) => !filters.source || filters.source === s;
    const branch = scope.branchId ? { branchId: scope.branchId } : {};

    const reservationWhere = {
      organizationId: scope.organizationId,
      operatingCompanyId: scope.companyId,
      ...branch,
      paymentAmount: { not: null },
    };
    const depositWhere = { paymentAmount: { not: null }, rental: { operatingCompanyId: scope.companyId, ...branch } };
    const rentWhere = { rental: { operatingCompanyId: scope.companyId, ...branch } };
    const pendingChargeWhere = {
      organizationId: scope.organizationId,
      operatingCompanyId: scope.companyId,
      ...branch,
      status: 'PAID',
      paidAt: { not: null },
    };

    const [
      reservations,
      reservationTotal,
      deposits,
      depositTotal,
      rents,
      rentTotal,
      paidCharges,
      paidChargeTotal,
    ] = await Promise.all([
      wants('RESERVATION')
        ? this.prisma.reservation.findMany({
            where: reservationWhere,
            orderBy: [{ paymentValidatedAt: 'desc' }, { id: 'desc' }],
            take,
            include: PARTY,
          })
        : [],
      wants('RESERVATION') ? this.prisma.reservation.count({ where: reservationWhere }) : 0,
      wants('GUARANTEE')
        ? this.prisma.rentalDeposit.findMany({
            where: depositWhere,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take,
            include: { rental: { include: PARTY } },
          })
        : [],
      wants('GUARANTEE') ? this.prisma.rentalDeposit.count({ where: depositWhere }) : 0,
      wants('RENT')
        ? this.prisma.rentalPayment.findMany({
            where: rentWhere,
            orderBy: [{ registeredAt: 'desc' }, { id: 'desc' }],
            take,
            include: { rental: { include: PARTY } },
          })
        : [],
      wants('RENT') ? this.prisma.rentalPayment.count({ where: rentWhere }) : 0,
      wants('PENDING_CHARGE') && typeof this.prisma.returnPendingCharge?.findMany === 'function'
        ? this.prisma.returnPendingCharge.findMany({
            where: pendingChargeWhere,
            orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
            take,
            include: {
              customer: { select: { fullName: true } },
              rental: { select: { vehicle: { select: { plate: true } } } },
            },
          })
        : [],
      wants('PENDING_CHARGE') && typeof this.prisma.returnPendingCharge?.count === 'function'
        ? this.prisma.returnPendingCharge.count({ where: pendingChargeWhere })
        : 0,
    ]);

    const movements: PaymentMovement[] = [
      ...reservations.map((r) => ({
        id: r.id,
        source: 'RESERVATION' as const,
        amount: Number(r.paymentAmount),
        currency: r.currency,
        method: r.paymentMethod,
        operationNumber: r.paymentOperationNumber,
        payerName: r.payerName,
        payerDocumentNumber: null,
        voucherUrl: r.paymentVoucherDocumentId,
        registeredAt: r.paymentValidatedAt ?? r.createdAt,
        registeredBy: r.paymentRegisteredBy,
        reservationId: r.id,
        rentalId: null,
        clientName: r.customer?.fullName ?? '',
        vehiclePlate: r.vehicle?.plate ?? null,
      })),
      ...deposits.map((d) => ({
        id: d.id,
        source: 'GUARANTEE' as const,
        amount: Number(d.paymentAmount),
        currency: d.currency,
        method: d.paymentMethod,
        operationNumber: d.paymentOperationNumber,
        payerName: d.payerName,
        payerDocumentNumber: d.payerDocumentNumber,
        voucherUrl: d.paymentVoucherDocumentId,
        registeredAt: d.createdAt,
        registeredBy: d.paymentRegisteredBy,
        reservationId: null,
        rentalId: d.rentalId,
        clientName: d.rental?.customer?.fullName ?? '',
        vehiclePlate: d.rental?.vehicle?.plate ?? null,
      })),
      ...rents.map((p) => {
        const lines = Array.isArray(p.breakdownLines)
          ? (p.breakdownLines as unknown as RentalChargeBreakdownLine[])
          : null;
        return {
          id: p.id,
          source: 'RENT' as const,
          amount: Number(p.amount),
          currency: p.currency,
          method: p.method,
          operationNumber: p.operationNumber,
          payerName: p.payerName,
          payerDocumentNumber: p.payerDocumentNumber,
          voucherUrl: p.voucherDocumentId,
          registeredAt: p.registeredAt,
          registeredBy: p.registeredBy,
          reservationId: null,
          rentalId: p.rentalId,
          clientName: p.rental?.customer?.fullName ?? '',
          vehiclePlate: p.rental?.vehicle?.plate ?? null,
          ...(lines && lines.length > 0
            ? {
                lines,
                breakdownSummary: formatBreakdownLinesSummary(lines, Number(p.amount), p.currency),
              }
            : {}),
        };
      }),
      ...paidCharges.map((c) => {
        const conceptLabel = formatPendingChargeConcept(c.concept);
        return {
          id: c.id,
          source: 'PENDING_CHARGE' as const,
          amount: Number(c.paidAmount ?? c.amount),
          currency: c.currency,
          method: c.paymentMethod,
          operationNumber: c.paymentOperationNumber,
          payerName: c.payerName ?? c.customer?.fullName ?? null,
          payerDocumentNumber: c.payerDocumentNumber,
          voucherUrl: c.voucherDocumentId,
          registeredAt: c.paidAt ?? c.updatedAt,
          registeredBy: c.paidBy ?? c.createdBy,
          reservationId: null,
          rentalId: c.rentalId,
          clientName: c.customer?.fullName ?? '',
          vehiclePlate: c.rental?.vehicle?.plate ?? null,
          breakdownSummary: c.description ? `${conceptLabel} — ${c.description}` : conceptLabel,
        };
      }),
    ];

    movements.sort((a, b) => b.registeredAt.getTime() - a.registeredAt.getTime() || b.id.localeCompare(a.id));
    const page = movements.slice(filters.offset, filters.offset + filters.limit);
    return {
      data: await this.withVoucherUrls(page),
      total: reservationTotal + depositTotal + rentTotal + paidChargeTotal,
    };
  }

  /** Reemplaza el id del voucher por la URL del archivo subido (reserva y alquiler guardan sus documentos aparte). */
  private async withVoucherUrls(page: PaymentMovement[]): Promise<PaymentMovement[]> {
    const reservationIds = page.filter((m) => m.source === 'RESERVATION' && m.voucherUrl).map((m) => m.voucherUrl as string);
    const rentalIds = page.filter((m) => m.source !== 'RESERVATION' && m.voucherUrl).map((m) => m.voucherUrl as string);
    const [reservationDocs, rentalDocs] = await Promise.all([
      reservationIds.length
        ? this.prisma.reservationDocument.findMany({ where: { id: { in: reservationIds } }, select: { id: true, objectUrl: true } })
        : [],
      rentalIds.length
        ? this.prisma.rentalDocument.findMany({ where: { id: { in: rentalIds } }, select: { id: true, objectUrl: true } })
        : [],
    ]);
    const urlById = new Map<string, string>([...reservationDocs, ...rentalDocs].map((d) => [d.id, d.objectUrl]));
    return page.map((m) => ({ ...m, voucherUrl: m.voucherUrl ? (urlById.get(m.voucherUrl) ?? null) : null }));
  }
}
