import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InquiryRepositoryPort, InquiryRecord } from '../ports/inquiry-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  InquiryCustomerRedError,
  InquiryNotTransitionableError,
  InvalidEstimatedDaysError,
} from '../../domain/inquiry-errors';
import { UpdateInquiryCommand } from './update-inquiry.command';
import { QuoteCommand } from './quote.command';
import { QuoteHandler } from './quote.handler';

/**
 * T11 (Adenda 27-nov): Edición de una consulta existente.
 * Permite actualizar datos del viaje (destino, días, fechas, pasajeros, trocha),
 * datos de contacto y cliente formal en consultas activas (SOLO_PRECIO, REGISTRADA, COTIZADA).
 * Rechaza edición en estados terminales (CONVERTIDA, CERRADA_SIN_CONVERSION, CANCELADA).
 * Valida semáforo de cliente (rechaza ROJO con 422 CUSTOMER_BLOCKED).
 *
 * F4 (pruebas Chrome 07-dic): si la consulta ya está COTIZADA y cambian los días, la
 * cotización vigente queda desfasada (la conversión a reserva/alquiler lee la última
 * `Quotation`). Se recotiza con el mismo vehículo y plan y las tarifas vigentes de Flota,
 * generando un nuevo snapshot; si Flota rechaza (no elegible/no disponible) el error se
 * propaga y la consulta conserva los datos editados.
 */
@Injectable()
export class UpdateInquiryHandler {
  constructor(
    private readonly inquiries: InquiryRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly quoteHandler: QuoteHandler,
  ) {}

  async execute(command: UpdateInquiryCommand): Promise<InquiryRecord> {
    if (command.snapshot?.estimatedDays !== undefined) {
      if (
        typeof command.snapshot.estimatedDays !== 'number' ||
        !Number.isInteger(command.snapshot.estimatedDays) ||
        command.snapshot.estimatedDays <= 0
      ) {
        throw new InvalidEstimatedDaysError();
      }
    }

    if (command.snapshot?.destination !== undefined) {
      if (typeof command.snapshot.destination !== 'string' || !command.snapshot.destination.trim()) {
        throw new BadRequestException({
          code: 'DESTINATION_REQUIRED',
          detail: 'El destino no puede estar vacío ni ser nulo.',
        });
      }
    }

    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });
    await this.matrixAuth.assertAllowed(
      context.organizationId,
      context.roleId,
      'INQUIRY',
      'REGISTER',
      { companyId: context.companyId, branchId: context.branchId },
    );

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
    };

    const existing = await this.inquiries.findById(command.inquiryId, scope);
    if (!existing) {
      throw new NotFoundException({
        code: 'INQUIRY_NOT_FOUND',
        detail: 'La consulta no existe en el contexto de sede/empresa autorizado.',
      });
    }

    // Estados terminales no son editables
    if (
      existing.status === 'CONVERTIDA' ||
      existing.status === 'CERRADA_SIN_CONVERSION' ||
      existing.status === 'CANCELADA'
    ) {
      throw new InquiryNotTransitionableError(existing.status);
    }

    const customerId = command.customerId;
    if (customerId) {
      const customer = await this.inquiries.findCustomerById(customerId);
      if (
        !customer ||
        customer.organizationId !== context.organizationId ||
        customer.operatingCompanyId !== context.companyId
      ) {
        throw new NotFoundException({
          code: 'CUSTOMER_NOT_FOUND',
          detail: 'El cliente indicado no existe en esta empresa.',
        });
      }
      if (customer.status === 'ROJO') {
        throw new InquiryCustomerRedError();
      }
    }

    const updated = await this.inquiries.update({
      id: command.inquiryId,
      expectedVersion: command.expectedVersion,
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
      channel: command.channel,
      customerId,
      destination: command.snapshot?.destination?.trim(),
      ...(command.snapshot?.destinationId !== undefined ? { destinationId: command.snapshot.destinationId } : {}),
      estimatedDays: command.snapshot?.estimatedDays,
      travelStartDate: command.snapshot?.travelStartDate,
      partySize: command.snapshot?.partySize,
      isDirtRoad: command.snapshot?.isDirtRoad,
      touristUse: command.snapshot?.touristUse,
      requestedTransmission: command.snapshot?.requestedTransmission,
      contactName: command.contactName,
      contactPhone: command.contactPhone,
      inquiryDetails: command.inquiryDetails,
    });

    return this.requoteIfStale(command, existing.status, updated);
  }

  private async requoteIfStale(
    command: UpdateInquiryCommand,
    previousStatus: InquiryRecord['status'],
    updated: InquiryRecord,
  ): Promise<InquiryRecord> {
    if (previousStatus !== 'COTIZADA' || command.snapshot?.estimatedDays === undefined) return updated;
    const latest = updated.quotations?.[0];
    if (!latest || latest.estimatedDays === updated.estimatedDays) return updated;
    return this.quoteHandler.execute(
      new QuoteCommand(
        updated.id,
        command.firebaseUid,
        command.companyId,
        command.branchId,
        updated.version,
        latest.vehicleId,
        updated.destination ?? latest.destination,
        updated.estimatedDays as number,
        (latest.plan ?? 'NORMAL') as 'NORMAL' | 'PLUS' | 'LIBRE',
      ),
    );
  }
}
