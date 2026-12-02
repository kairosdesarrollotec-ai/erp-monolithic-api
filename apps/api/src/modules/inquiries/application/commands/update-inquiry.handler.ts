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

/**
 * T11 (Adenda 27-nov): Edición de una consulta existente.
 * Permite actualizar datos del viaje (destino, días, fechas, pasajeros, trocha),
 * datos de contacto y cliente formal en consultas activas (SOLO_PRECIO, REGISTRADA, COTIZADA).
 * Rechaza edición en estados terminales (CONVERTIDA, CERRADA_SIN_CONVERSION, CANCELADA).
 * Valida semáforo de cliente (rechaza ROJO con 422 CUSTOMER_BLOCKED).
 */
@Injectable()
export class UpdateInquiryHandler {
  constructor(
    private readonly inquiries: InquiryRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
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

    return this.inquiries.update({
      id: command.inquiryId,
      expectedVersion: command.expectedVersion,
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
      channel: command.channel,
      customerId,
      destination: command.snapshot?.destination?.trim(),
      estimatedDays: command.snapshot?.estimatedDays,
      travelStartDate: command.snapshot?.travelStartDate,
      partySize: command.snapshot?.partySize,
      isDirtRoad: command.snapshot?.isDirtRoad,
      touristUse: command.snapshot?.touristUse,
      contactName: command.contactName,
      contactPhone: command.contactPhone,
      inquiryDetails: command.inquiryDetails,
    });
  }
}
