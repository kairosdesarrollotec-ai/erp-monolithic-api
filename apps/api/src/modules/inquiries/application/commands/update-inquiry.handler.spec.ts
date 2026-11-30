import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UpdateInquiryHandler } from './update-inquiry.handler';
import { UpdateInquiryCommand } from './update-inquiry.command';
import {
  InquiryCustomerRedError,
  InquiryNotTransitionableError,
  InvalidEstimatedDaysError,
} from '../../domain/inquiry-errors';
import { BRANCH, COMPANY, ORG } from '../../testing/inquiry-test-fixtures';

describe('UpdateInquiryHandler (T11 - Adenda 27-nov)', () => {
  const UID = 'uid-front-1';

  const workContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: ORG,
      companyId: COMPANY,
      branchId: BRANCH,
      roleId: 'role-front',
    }),
  } as any;

  const matrixAuth = {
    assertAllowed: jest.fn().mockResolvedValue(undefined),
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('actualiza exitosamente una consulta en estado REGISTRADA', async () => {
    const existingInquiry = {
      id: 'inq-1',
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      status: 'REGISTRADA',
      version: 1,
      destination: 'Ica',
      estimatedDays: 2,
    };

    const updatedRecord = {
      ...existingInquiry,
      destination: 'Paracas',
      estimatedDays: 4,
      version: 2,
    };

    const inquiries = {
      findById: jest.fn().mockResolvedValue(existingInquiry),
      update: jest.fn().mockResolvedValue(updatedRecord),
    } as any;

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);
    const command = new UpdateInquiryCommand(
      'inq-1',
      UID,
      COMPANY,
      BRANCH,
      1,
      { destination: 'Paracas', estimatedDays: 4 },
      'WHATSAPP',
    );

    const result = await handler.execute(command);

    expect(result.destination).toBe('Paracas');
    expect(result.estimatedDays).toBe(4);
    expect(result.version).toBe(2);
    expect(inquiries.update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'inq-1',
        expectedVersion: 1,
        destination: 'Paracas',
        estimatedDays: 4,
        channel: 'WHATSAPP',
      }),
    );
  });

  it('actualiza exitosamente una consulta en estado SOLO_PRECIO', async () => {
    const existingInquiry = {
      id: 'inq-quick-1',
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      status: 'SOLO_PRECIO',
      version: 1,
      contactName: 'Carlos',
      contactPhone: '987654321',
    };

    const inquiries = {
      findById: jest.fn().mockResolvedValue(existingInquiry),
      update: jest.fn().mockResolvedValue({ ...existingInquiry, contactName: 'Carlos Gomez', version: 2 }),
    } as any;

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);
    const command = new UpdateInquiryCommand(
      'inq-quick-1',
      UID,
      COMPANY,
      BRANCH,
      undefined,
      undefined,
      undefined,
      undefined,
      'Carlos Gomez',
    );

    const result = await handler.execute(command);
    expect(result.contactName).toBe('Carlos Gomez');
  });

  it('rechaza edición de consulta en estado terminal CONVERTIDA', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({
        id: 'inq-converted-1',
        status: 'CONVERTIDA',
      }),
    } as any;

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);
    const command = new UpdateInquiryCommand('inq-converted-1', UID, COMPANY, BRANCH);

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryNotTransitionableError);
  });

  it('rechaza edición si la consulta no existe (404 INQUIRY_NOT_FOUND)', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue(null),
    } as any;

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);
    const command = new UpdateInquiryCommand('inq-non-existent', UID, COMPANY, BRANCH);

    await expect(handler.execute(command)).rejects.toMatchObject({
      response: { code: 'INQUIRY_NOT_FOUND' },
    });
  });

  it('rechaza si se pasa estimatedDays inválido (menor o igual a cero o no entero)', async () => {
    const inquiries = { findById: jest.fn() } as any;
    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);

    const command = new UpdateInquiryCommand(
      'inq-1',
      UID,
      COMPANY,
      BRANCH,
      undefined,
      { estimatedDays: 0 },
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InvalidEstimatedDaysError);
  });

  it('rechaza si se pasa destination vacío', async () => {
    const inquiries = { findById: jest.fn() } as any;
    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);

    const command = new UpdateInquiryCommand(
      'inq-1',
      UID,
      COMPANY,
      BRANCH,
      undefined,
      { destination: '   ' },
    );

    await expect(handler.execute(command)).rejects.toMatchObject({
      response: { code: 'DESTINATION_REQUIRED' },
    });
  });

  it('rechaza si el cliente asignado está en semáforo ROJO (422 CUSTOMER_BLOCKED)', async () => {
    const existingInquiry = {
      id: 'inq-1',
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      status: 'REGISTRADA',
      version: 1,
    };

    const inquiries = {
      findById: jest.fn().mockResolvedValue(existingInquiry),
      findCustomerById: jest.fn().mockResolvedValue({
        id: 'cust-red',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        status: 'ROJO',
      }),
    } as any;

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth);
    const command = new UpdateInquiryCommand(
      'inq-1',
      UID,
      COMPANY,
      BRANCH,
      undefined,
      undefined,
      undefined,
      'cust-red',
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryCustomerRedError);
  });
});
