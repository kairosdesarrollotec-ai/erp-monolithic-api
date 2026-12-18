import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InquiryRepositoryPort, InquiryRecord } from '../ports/inquiry-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import {
  InquiryCustomerRedError,
  InquiryNotTransitionableError,
  InvalidEstimatedDaysError,
} from '../../domain/inquiry-errors';
import { assertValidIdentityDocument } from '../../../../common/domain/identity-document';
import { CompleteQuickInquiryCommand } from './complete-quick-inquiry.command';

/**
 * Fase 2 Ítem F: Completa una consulta en «Solo precio» cuando el cliente decide cotizar o avanzar.
 * Pasa de SOLO_PRECIO a REGISTRADA sobre el mismo registro y asigna quickCompletedAt.
 * Exige los datos requeridos por CON-02 (cliente formal o prospecto, destino, días estimados).
 * Rechaza clientes en semáforo ROJO con 422 CUSTOMER_BLOCKED.
 */
@Injectable()
export class CompleteQuickInquiryHandler {
  constructor(
    private readonly inquiries: InquiryRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly clock: ClockPort,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(command: CompleteQuickInquiryCommand): Promise<InquiryRecord> {
    if (!command.customerId && !command.prospect) {
      throw new BadRequestException({
        code: 'PROSPECT_OR_CUSTOMER_REQUIRED',
        detail: 'Debe indicar un cliente formal (customerId) o los datos del prospecto para completar la consulta.',
      });
    }

    if (!Number.isInteger(command.snapshot.estimatedDays) || command.snapshot.estimatedDays <= 0) {
      throw new InvalidEstimatedDaysError();
    }

    if (!command.snapshot.destination || !command.snapshot.destination.trim()) {
      throw new BadRequestException({
        code: 'DESTINATION_REQUIRED',
        detail: 'El destino es obligatorio para completar la consulta.',
      });
    }

    if (command.prospect) {
      assertValidIdentityDocument(command.prospect.documentType, command.prospect.documentNumber);
    }

    if (command.prospect?.countryEntryDate && command.prospect.nationality !== 'EXTRANJERO') {
      throw new BadRequestException({
        code: 'COUNTRY_ENTRY_DATE_ONLY_FOR_FOREIGNERS',
        detail: 'La fecha de ingreso al país solo aplica a clientes extranjeros.',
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

    if (existing.status !== 'SOLO_PRECIO') {
      throw new InquiryNotTransitionableError(existing.status);
    }

    let customerId: string;

    if (command.customerId) {
      const customer = await this.inquiries.findCustomerById(command.customerId);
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
      customerId = customer.id;
    } else {
      const prospect = command.prospect!;
      const existingCustomer = await this.inquiries.findCustomerByDocument(
        prospect.documentType,
        prospect.documentNumber,
        context.companyId,
      );

      if (existingCustomer) {
        if (existingCustomer.status === 'ROJO') {
          throw new InquiryCustomerRedError();
        }
        customerId = existingCustomer.id;
      } else {
        const createdByName = this.nameResolver
          ? await this.nameResolver.resolveName(command.firebaseUid, context.companyId)
          : null;
        const created = await this.inquiries.createCustomer({
          organizationId: context.organizationId,
          operatingCompanyId: context.companyId,
          fullName: prospect.fullName.trim(),
          documentType: prospect.documentType,
          documentNumber: prospect.documentNumber,
          nationality: prospect.nationality,
          countryEntryDate: prospect.countryEntryDate,
          createdBy: command.firebaseUid,
          createdByName,
        });
        customerId = created.id;
      }
    }

    const now = this.clock.now();

    return this.inquiries.completeQuick({
      id: command.inquiryId,
      expectedVersion: command.expectedVersion,
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
      customerId,
      destination: command.snapshot.destination.trim(),
      ...(command.snapshot.destinationId !== undefined ? { destinationId: command.snapshot.destinationId } : {}),
      estimatedDays: command.snapshot.estimatedDays,
      touristUse: command.snapshot.touristUse ?? true,
      travelStartDate: command.snapshot.travelStartDate,
      partySize: command.snapshot.partySize,
      isDirtRoad: command.snapshot.isDirtRoad ?? false,
      requestedTransmission: command.snapshot.requestedTransmission ?? null,
      quickCompletedAt: now,
    });
  }
}
