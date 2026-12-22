import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import {
  InquiryRepositoryPort,
  InquiryRecord,
  InquirySummaryRecord,
  InquiryScope,
  CreateInquiryInput,
  CreateQuickInquiryInput,
  CompleteQuickInquiryInput,
  UpdateInquiryInput,
  CreateCustomerInput,
  ListInquiriesFilter,
  QuoteInquiryInput,
  CloseInquiryInput,
  StaleInquiryRecord,
  ConvertToReservationInput,
  ConvertToRentalInput,
  CustomerRecord,
  InteractionInput,
} from '../../application/ports/inquiry-repository.port';
import { InquiryStatus } from '../../domain/inquiry-status';
import { InquiryVersionConflictError } from '../../domain/inquiry-errors';
import { normalizePeruvianPhone } from '../../domain/phone-normalization';

/**
 * Hallazgo MEDIO de revision PR#6/PR#7 ("casts `as unknown as` ocultan la
 * verificacion real del cliente Prisma"): los tipos se derivan del
 * cliente generado (`Prisma.InquiryGetPayload`), sin casts. Compila solo
 * contra un `prisma generate` del schema actual.
 */
/**
 * Orden de las colecciones del detalle (documentado en inquiries.yaml):
 * - `interactions`: cronologico ASC (la ultima es la mas reciente).
 * - `quotations`: de la MAS RECIENTE a la mas antigua (DESC) - `quotations[0]`
 *   es la vigente. Asi lo consumen create-rental/complete-delivery; el front
 *   debe leer `latestQuotationId` o el elemento 0, nunca `length - 1`.
 */
const DETAIL_INCLUDE = {
  interactions: { orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] },
  quotations: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
  customer: { select: { nationality: true, documentType: true } },
} satisfies Prisma.InquiryInclude;

type InquiryRow = Prisma.InquiryGetPayload<Record<string, never>>;
type InquiryDetailRow = Prisma.InquiryGetPayload<{ include: typeof DETAIL_INCLUDE }>;

function toSummary(row: InquiryRow): InquirySummaryRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    operatingCompanyId: row.operatingCompanyId,
    branchId: row.branchId,
    customerId: row.customerId,
    channel: row.channel,
    touristUse: row.touristUse,
    destination: row.destination,
    destinationId: row.destinationId ?? null,
    estimatedDays: row.estimatedDays,
    travelStartDate: row.travelStartDate,
    partySize: row.partySize,
    isDirtRoad: row.isDirtRoad ?? false,
    requestedTransmission: (row.requestedTransmission as 'MANUAL' | 'AUTOMATIC' | null | undefined) ?? null,
    dataOrigin: row.dataOrigin,
    status: row.status,
    closedReason: row.closedReason,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    inquiryDetails: row.inquiryDetails,
    quickCompletedAt: row.quickCompletedAt,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    createdByName: (row as any).createdByName ?? null,
    version: row.version,
  };
}

function toRecord(row: InquiryDetailRow): InquiryRecord {
  return {
    ...toSummary(row),
    customerNationality: row.customer?.nationality ?? null,
    customerDocumentType: row.customer?.documentType ?? null,
    interactions: row.interactions.map((interaction) => ({
      id: interaction.id,
      channel: interaction.channel,
      occurredAt: interaction.occurredAt,
      outcome: interaction.outcome,
      note: interaction.note,
    })),
    quotations: row.quotations.map((quotation) => ({
      id: quotation.id,
      vehicleId: quotation.vehicleId,
      rateCardVersionId: quotation.rateCardVersionId,
      destination: quotation.destination,
      estimatedDays: quotation.estimatedDays,
      amount: quotation.amount.toFixed(2),
      currency: quotation.currency,
      plan: quotation.plan ?? null,
      validUntil: quotation.validUntil,
      createdAt: quotation.createdAt,
    })),
  };
}

/** Escribe la fila append-only de `interactions` (hallazgo CON P-06); sin canal no hay fila. */
async function appendInteraction(
  client: Prisma.TransactionClient,
  inquiryId: string,
  interaction: InteractionInput | undefined,
): Promise<void> {
  if (!interaction || !interaction.channel) return;
  await client.interaction.create({
    data: {
      inquiryId,
      channel: interaction.channel,
      outcome: interaction.outcome,
      note: interaction.note ?? null,
    },
  });
}

function scopeWhere(id: string, scope: InquiryScope): Prisma.InquiryWhereInput {
  return {
    id,
    organizationId: scope.organizationId,
    operatingCompanyId: scope.operatingCompanyId,
    branchId: scope.branchId,
  };
}

@Injectable()
export class PrismaInquiryRepository implements InquiryRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveDirtRoadFromDestination(
    client: Pick<PrismaService, 'destination'>,
    destinationId: string | null | undefined,
    explicitIsDirtRoad: boolean | undefined,
  ): Promise<boolean> {
    if (destinationId && client.destination && typeof client.destination.findUnique === 'function') {
      const dest = await client.destination.findUnique({
        where: { id: destinationId },
        select: { routeType: true, allowAllVehicles: true },
      });
      if (dest && dest.routeType !== 'PISTA' && !dest.allowAllVehicles) {
        return true;
      }
    }
    return explicitIsDirtRoad ?? false;
  }

  async create(input: CreateInquiryInput): Promise<InquiryRecord> {
    const effectiveDirtRoad = await this.resolveDirtRoadFromDestination(
      this.prisma,
      input.destinationId,
      input.isDirtRoad,
    );
    const created = await this.prisma.inquiry.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        branchId: input.branchId,
        customerId: input.customerId,
        channel: input.channel,
        touristUse: input.touristUse,
        destination: input.destination,
        destinationId: input.destinationId ?? null,
        estimatedDays: input.estimatedDays,
        travelStartDate: input.travelStartDate,
        partySize: input.partySize,
        isDirtRoad: effectiveDirtRoad,
        requestedTransmission: input.requestedTransmission ?? null,
        dataOrigin: 'CON02',
        createdBy: input.createdBy,
        createdByName: input.createdByName ?? null,
        // P-06: primera fila del historial (append-only) al registrar.
        interactions: { create: { channel: input.channel, outcome: 'REGISTRADA', note: null } },
      },
      include: DETAIL_INCLUDE,
    });
    return toRecord(created);
  }

  async createQuick(input: CreateQuickInquiryInput): Promise<InquiryRecord> {
    const created = await this.prisma.inquiry.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        branchId: input.branchId,
        channel: input.channel,
        contactName: input.contactName ?? null,
        contactPhone: input.contactPhone,
        inquiryDetails: input.inquiryDetails,
        touristUse: true,
        dataOrigin: 'CON02',
        status: 'SOLO_PRECIO',
        createdAt: input.inquiryDate ?? new Date(),
        createdBy: input.createdBy,
        createdByName: input.createdByName ?? null,
        interactions: {
          create: {
            channel: input.channel,
            outcome: 'SOLO_PRECIO',
            note: input.inquiryDetails,
            occurredAt: input.inquiryDate ?? new Date(),
          },
        },
      },
      include: DETAIL_INCLUDE,
    });
    return toRecord(created);
  }

  async completeQuick(input: CompleteQuickInquiryInput): Promise<InquiryRecord> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.inquiry.findFirst({
        where: scopeWhere(input.id, input),
        select: { id: true, channel: true },
      });
      const effectiveDirtRoad = await this.resolveDirtRoadFromDestination(
        tx,
        input.destinationId,
        input.isDirtRoad,
      );
      const result = await tx.inquiry.updateMany({
        where: {
          ...scopeWhere(input.id, input),
          version: input.expectedVersion,
          status: 'SOLO_PRECIO',
        },
        data: {
          status: 'REGISTRADA',
          customerId: input.customerId,
          destination: input.destination,
          destinationId: input.destinationId ?? null,
          estimatedDays: input.estimatedDays,
          touristUse: input.touristUse ?? true,
          travelStartDate: input.travelStartDate ?? null,
          partySize: input.partySize ?? null,
          isDirtRoad: effectiveDirtRoad,
          requestedTransmission: input.requestedTransmission ?? null,
          quickCompletedAt: input.quickCompletedAt,
          version: { increment: 1 },
        },
      });
      if (result.count === 0) {
        throw new InquiryVersionConflictError();
      }
      await appendInteraction(tx, input.id, {
        channel: existing?.channel ?? 'WHATSAPP',
        outcome: 'REGISTRADA',
        note: 'Consulta completada desde Solo precio',
      });
      const updated = await tx.inquiry.findFirstOrThrow({
        where: scopeWhere(input.id, input),
        include: DETAIL_INCLUDE,
      });
      return toRecord(updated);
    });
  }

  async update(input: UpdateInquiryInput): Promise<InquiryRecord> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.inquiry.findFirst({
        where: scopeWhere(input.id, input),
      });
      if (!existing) {
        throw new InquiryVersionConflictError();
      }

      const where: Prisma.InquiryWhereInput = {
        ...scopeWhere(input.id, input),
      };
      if (input.expectedVersion !== undefined) {
        where.version = input.expectedVersion;
      }

      const data: Prisma.InquiryUncheckedUpdateManyInput = {
        version: { increment: 1 },
      };
      if (input.channel !== undefined) data.channel = input.channel;
      if (input.customerId !== undefined) {
        data.customerId = input.customerId ?? null;
      }
      if (input.touristUse !== undefined) data.touristUse = input.touristUse;
      if (input.destination !== undefined) data.destination = input.destination;
      if (input.destinationId !== undefined) data.destinationId = input.destinationId;
      if (input.estimatedDays !== undefined) data.estimatedDays = input.estimatedDays;
      if (input.travelStartDate !== undefined) data.travelStartDate = input.travelStartDate;
      if (input.partySize !== undefined) data.partySize = input.partySize;
      if (input.destinationId) {
        const dest =
          tx.destination && typeof tx.destination.findUnique === 'function'
            ? await tx.destination.findUnique({
                where: { id: input.destinationId },
                select: { routeType: true, allowAllVehicles: true },
              })
            : null;
        if (dest && dest.routeType !== 'PISTA' && !dest.allowAllVehicles) {
          data.isDirtRoad = true;
        } else if (input.isDirtRoad !== undefined) {
          data.isDirtRoad = input.isDirtRoad;
        }
      } else if (input.isDirtRoad !== undefined) {
        data.isDirtRoad = input.isDirtRoad;
      }
      if (input.requestedTransmission !== undefined) data.requestedTransmission = input.requestedTransmission;
      if (input.contactName !== undefined) data.contactName = input.contactName;
      if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone;
      if (input.inquiryDetails !== undefined) data.inquiryDetails = input.inquiryDetails;

      const result = await tx.inquiry.updateMany({
        where,
        data,
      });

      if (result.count === 0) {
        throw new InquiryVersionConflictError();
      }

      await appendInteraction(tx, input.id, {
        channel: input.channel ?? existing.channel ?? 'WHATSAPP',
        outcome: existing.status,
        note: 'Consulta modificada',
      });

      const updated = await tx.inquiry.findFirstOrThrow({
        where: scopeWhere(input.id, input),
        include: DETAIL_INCLUDE,
      });
      return toRecord(updated);
    });
  }

  async findById(id: string, scope: InquiryScope, tx?: Prisma.TransactionClient): Promise<InquiryRecord | null> {
    const client = tx ?? this.prisma;
    const row = await client.inquiry.findFirst({ where: scopeWhere(id, scope), include: DETAIL_INCLUDE });
    return row ? toRecord(row) : null;
  }

  /**
   * CON-01. Hallazgo MEDIO de revalidacion PR#7:
   * - proyeccion de resumen (sin `include` de historial);
   * - keyset REAL sobre (createdAt DESC, id DESC): la pagina siguiente son
   *   las filas con createdAt anterior al cursor, o el mismo createdAt con
   *   id menor. Antes `cursorCreatedAt` se ignoraba y solo se usaba el id.
   *   Respaldado por el indice (org, company, branch, created_at DESC,
   *   id DESC).
   */
  async list(filter: ListInquiriesFilter): Promise<InquirySummaryRecord[]> {
    const and: Prisma.InquiryWhereInput[] = [];
    if (filter.createdFrom || filter.createdTo) {
      and.push({ createdAt: { gte: filter.createdFrom, lte: filter.createdTo } });
    }
    if (filter.cursor) {
      and.push({
        OR: [
          { createdAt: { lt: filter.cursor.createdAt } },
          { createdAt: filter.cursor.createdAt, id: { lt: filter.cursor.id } },
        ],
      });
    }
    const rows = await this.prisma.inquiry.findMany({
      where: {
        organizationId: filter.organizationId,
        operatingCompanyId: filter.operatingCompanyId,
        branchId: filter.branchId,
        customerId: filter.customerId,
        channel: filter.channel,
        status: filter.status,
        ...(filter.createdBy ? { createdBy: filter.createdBy } : {}),
        AND: and,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(toSummary);
  }

  async findCustomerById(id: string): Promise<CustomerRecord | null> {
    return this.prisma.customer.findUnique({
      where: { id },
      select: { id: true, organizationId: true, operatingCompanyId: true, fullName: true, nationality: true, countryEntryDate: true, status: true },
    });
  }

  async findCustomerByPhone(phone: string, operatingCompanyId: string): Promise<CustomerRecord | null> {
    const { normalized, localDigits } = normalizePeruvianPhone(phone);
    return this.prisma.customer.findFirst({
      where: {
        operatingCompanyId,
        OR: [
          { phone: normalized },
          { phone: localDigits },
          { phone: { endsWith: localDigits } },
        ],
      },
      select: {
        id: true,
        organizationId: true,
        operatingCompanyId: true,
        fullName: true,
        nationality: true,
        countryEntryDate: true,
        status: true,
      },
    });
  }

  async findCustomerByDocument(
    documentType: string,
    documentNumber: string,
    operatingCompanyId: string,
  ): Promise<CustomerRecord | null> {
    return this.prisma.customer.findFirst({
      where: {
        operatingCompanyId,
        documentType,
        documentNumber,
      },
      select: {
        id: true,
        organizationId: true,
        operatingCompanyId: true,
        fullName: true,
        nationality: true,
        countryEntryDate: true,
        status: true,
      },
    });
  }

  async createCustomer(input: CreateCustomerInput): Promise<CustomerRecord> {
    const { randomUUID } = await import('crypto');
    const created = await this.prisma.customer.create({
      data: {
        id: randomUUID(),
        organizationId: input.organizationId,
        operatingCompanyId: input.operatingCompanyId,
        fullName: input.fullName,
        documentType: input.documentType,
        documentNumber: input.documentNumber,
        nationality: input.nationality,
        countryEntryDate: input.countryEntryDate,
        ...(input.createdBy ? { createdBy: input.createdBy } : {}),
        ...(input.createdByName ? { createdByName: input.createdByName } : {}),
      },
      select: { id: true, organizationId: true, operatingCompanyId: true, fullName: true, nationality: true, countryEntryDate: true },
    });
    return created;
  }

  /**
   * Crea el snapshot `Quotation` y transiciona a COTIZADA en una unica
   * transaccion, con re-verificacion de version y estado de origen en el
   * propio `WHERE`. `operatingCompanyId` de la cotizacion es el del scope
   * autorizado: las FKs compuestas (inquiry y vehicle) garantizan en la
   * base que consulta, vehiculo y cotizacion son de la misma empresa.
   */
  async quote(input: QuoteInquiryInput, fromStatuses: InquiryStatus[]): Promise<InquiryRecord> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.inquiry.updateMany({
        where: { ...scopeWhere(input.id, input), version: input.expectedVersion, status: { in: fromStatuses } },
        data: { status: 'COTIZADA', version: { increment: 1 } },
      });
      if (result.count === 0) {
        throw new InquiryVersionConflictError();
      }

      await tx.quotation.create({
        data: {
          inquiryId: input.id,
          operatingCompanyId: input.operatingCompanyId,
          vehicleId: input.vehicleId,
          rateCardVersionId: input.rateCardVersionId,
          destination: input.destination,
          estimatedDays: input.estimatedDays,
          amount: new Prisma.Decimal(input.amount),
          currency: input.currency,
          plan: input.plan ?? 'NORMAL',
          validUntil: input.validUntil,
        },
      });
      await appendInteraction(tx, input.id, input.interaction);

      const updated = await tx.inquiry.findFirstOrThrow({
        where: scopeWhere(input.id, input),
        include: DETAIL_INCLUDE,
      });
      return toRecord(updated);
    });
  }

  async findStaleOpenInquiries(cutoff: Date, limit: number): Promise<StaleInquiryRecord[]> {
    const rows = await this.prisma.inquiry.findMany({
      where: {
        status: { in: ['REGISTRADA', 'COTIZADA'] },
        createdAt: { lt: cutoff },
        // Una consulta con reserva (aunque sea borrador) o alquiler sigue viva: no se cierra sola.
        reservations: { none: {} },
        rentals: { none: {} },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: {
        id: true,
        organizationId: true,
        operatingCompanyId: true,
        branchId: true,
        version: true,
        channel: true,
        customerId: true,
        createdAt: true,
      },
    });
    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      operatingCompanyId: row.operatingCompanyId,
      branchId: row.branchId,
      version: row.version,
      channel: row.channel as StaleInquiryRecord['channel'],
      customerId: row.customerId,
      createdAt: row.createdAt,
    }));
  }

  async close(
    input: CloseInquiryInput,
    fromStatuses: InquiryStatus[],
    tx?: Prisma.TransactionClient,
  ): Promise<InquiryRecord> {
    const client = tx ?? this.prisma;
    const result = await client.inquiry.updateMany({
      where: { ...scopeWhere(input.id, input), version: input.expectedVersion, status: { in: fromStatuses } },
      data: { status: 'CERRADA_SIN_CONVERSION', closedReason: input.reason, version: { increment: 1 } },
    });
    if (result.count === 0) {
      throw new InquiryVersionConflictError();
    }
    await appendInteraction(client, input.id, input.interaction);
    const updated = await client.inquiry.findFirstOrThrow({
      where: scopeWhere(input.id, input),
      include: DETAIL_INCLUDE,
    });
    return toRecord(updated);
  }

  /**
   * A2 (H10): al crear una reserva en BORRADOR (DRAFT), la consulta NO puede quedar CONVERTIDA aún.
   * Permanece en COTIZADA (con bloqueo optimista por versión e interacción registrada) y pasa a CONVERTIDA
   * recién cuando la reserva se confirma (`PrismaReservationRepository.confirm`).
   */
  async convertToReservation(
    input: ConvertToReservationInput,
    fromStatuses: InquiryStatus[],
    tx: Prisma.TransactionClient,
  ): Promise<InquiryRecord> {
    const result = await tx.inquiry.updateMany({
      where: { ...scopeWhere(input.id, input), version: input.expectedVersion, status: { in: fromStatuses } },
      data: { version: { increment: 1 } },
    });
    if (result.count === 0) {
      throw new InquiryVersionConflictError();
    }
    await appendInteraction(tx, input.id, input.interaction);
    const updated = await tx.inquiry.findFirstOrThrow({
      where: scopeWhere(input.id, input),
      include: DETAIL_INCLUDE,
    });
    return toRecord(updated);
  }

  async convertToRental(
    input: ConvertToRentalInput,
    fromStatuses: InquiryStatus[],
    tx: Prisma.TransactionClient,
  ): Promise<InquiryRecord> {
    return this.markConverted(input, fromStatuses, tx);
  }

  /** BR-CON-002: COTIZADA -> CONVERTIDA condicionada por version y estado de origen. */
  private async markConverted(
    input: ConvertToReservationInput,
    fromStatuses: InquiryStatus[],
    tx: Prisma.TransactionClient,
  ): Promise<InquiryRecord> {
    const result = await tx.inquiry.updateMany({
      where: { ...scopeWhere(input.id, input), version: input.expectedVersion, status: { in: fromStatuses } },
      data: { status: 'CONVERTIDA', version: { increment: 1 } },
    });
    if (result.count === 0) {
      throw new InquiryVersionConflictError();
    }
    await appendInteraction(tx, input.id, input.interaction);
    const updated = await tx.inquiry.findFirstOrThrow({
      where: scopeWhere(input.id, input),
      include: DETAIL_INCLUDE,
    });
    return toRecord(updated);
  }
}
