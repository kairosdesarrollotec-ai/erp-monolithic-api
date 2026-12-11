import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CustomerRepositoryPort } from '../ports/customer-repository.port';
import { CustomerAccessService } from '../services/customer-access.service';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
import { CustomerDocumentAlreadyExistsError } from '../../domain/customer-errors';
import { assertValidIdentityDocument, assertValidPhone } from '../../../../common/domain/identity-document';
import { CreateCustomerCommand } from './create-customer.command';
import { Customer } from '../../domain/customer';

@Injectable()
export class CreateCustomerHandler {
  constructor(
    private readonly customers: CustomerRepositoryPort,
    private readonly access: CustomerAccessService,
    @Optional() private readonly nameResolver?: UserActorNameResolverService,
  ) {}

  async execute(command: CreateCustomerCommand): Promise<Customer> {
    if (command.countryEntryDate && command.nationality !== 'EXTRANJERO') {
      throw new BadRequestException({
        code: 'COUNTRY_ENTRY_DATE_ONLY_FOR_FOREIGNERS',
        detail: 'La fecha de ingreso al país solo aplica a clientes extranjeros.',
      });
    }

    assertValidIdentityDocument(command.documentType, command.documentNumber);
    assertValidPhone(command.phone);

    const { context } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'WRITE',
    );

    const existing = await this.customers.findByDocument(
      command.documentType.trim().toUpperCase(),
      command.documentNumber.trim(),
      {
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
      },
    );

    if (existing) {
      throw new CustomerDocumentAlreadyExistsError(command.documentType, command.documentNumber);
    }

    const createdByName = this.nameResolver
      ? await this.nameResolver.resolveName(command.firebaseUid, context.companyId)
      : null;

    try {
      return await this.customers.create({
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
        fullName: command.fullName.trim(),
        documentType: command.documentType.trim().toUpperCase(),
        documentNumber: command.documentNumber.trim(),
        nationality: command.nationality,
        countryEntryDate: command.countryEntryDate,
        email: command.email?.trim().toLowerCase() || null,
        phone: command.phone?.trim() || null,
        address: command.address?.trim() || null,
        createdBy: command.firebaseUid,
        ...(createdByName ? { createdByName } : {}),
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new CustomerDocumentAlreadyExistsError(command.documentType, command.documentNumber);
      }
      throw err;
    }
  }
}
