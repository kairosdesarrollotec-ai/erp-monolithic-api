import { BadRequestException, Injectable } from '@nestjs/common';
import { InquiryRepositoryPort, InquiryRecord } from '../ports/inquiry-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { InquiryCustomerRedError } from '../../domain/inquiry-errors';
import { normalizePeruvianPhone } from '../../domain/phone-normalization';
import { QUICK_INQUIRY_CHANNELS } from '../../domain/inquiry-channel';
import { CreateQuickInquiryCommand } from './create-quick-inquiry.command';

/**
 * Fase 2 Ítem F: Registro rápido manual de consultas («Solo precio»).
 * Permite registrar consultas breves vía WhatsApp o llamada telefónica sin cliente formal inicial.
 * Rechaza clientes en semáforo ROJO detectados por teléfono normalizado (+51).
 * Rechaza fechas de consulta en el futuro.
 */
@Injectable()
export class CreateQuickInquiryHandler {
  constructor(
    private readonly inquiries: InquiryRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: CreateQuickInquiryCommand): Promise<InquiryRecord> {
    if (!command.contactPhone || !command.contactPhone.trim()) {
      throw new BadRequestException({
        code: 'CONTACT_PHONE_REQUIRED',
        detail: 'El teléfono de contacto es obligatorio para el registro rápido.',
      });
    }

    if (!command.inquiryDetails || !command.inquiryDetails.trim()) {
      throw new BadRequestException({
        code: 'INQUIRY_DETAILS_REQUIRED',
        detail: 'Debe indicar qué preguntó el cliente (detalle de la consulta).',
      });
    }

    if (!(QUICK_INQUIRY_CHANNELS as readonly string[]).includes(command.channel)) {
      throw new BadRequestException({
        code: 'INVALID_QUICK_INQUIRY_CHANNEL',
        detail: 'El canal para registro rápido debe ser WhatsApp, llamada, oficina, TikTok, Instagram o Facebook.',
      });
    }

    const now = this.clock.now();
    if (command.inquiryDate && command.inquiryDate.getTime() > now.getTime()) {
      throw new BadRequestException({
        code: 'FUTURE_DATE_NOT_ALLOWED',
        detail: 'La fecha de la consulta no puede ser futura.',
      });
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

    // Normalizar teléfono (+51) y validar si el cliente ya existe y está en ROJO
    const { normalized } = normalizePeruvianPhone(command.contactPhone);
    const existingCustomer = await this.inquiries.findCustomerByPhone(
      normalized,
      context.companyId,
    );

    if (existingCustomer && existingCustomer.status === 'ROJO') {
      throw new InquiryCustomerRedError();
    }

    return this.inquiries.createQuick({
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
      channel: command.channel,
      contactName: command.contactName?.trim() || null,
      contactPhone: normalized,
      inquiryDetails: command.inquiryDetails.trim(),
      inquiryDate: command.inquiryDate ?? now,
      createdBy: command.firebaseUid,
    });
  }
}
