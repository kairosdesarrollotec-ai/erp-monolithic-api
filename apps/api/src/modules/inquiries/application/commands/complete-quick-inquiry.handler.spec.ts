import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CompleteQuickInquiryHandler } from './complete-quick-inquiry.handler';
import { CompleteQuickInquiryCommand } from './complete-quick-inquiry.command';
import {
  InquiryCustomerRedError,
  InquiryNotTransitionableError,
  InquiryVersionConflictError,
  InvalidEstimatedDaysError,
} from '../../domain/inquiry-errors';
import { BRANCH, COMPANY, ORG } from '../../testing/inquiry-test-fixtures';

describe('CompleteQuickInquiryHandler (Fase 2 Ítem F)', () => {
  const UID = 'uid-front-1';
  const NOW = new Date('2026-11-20T10:30:00Z');
  const clock = { now: () => NOW };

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

  it('SC-INQ-03: completa consulta rápida exitosamente pasando a REGISTRADA sobre el mismo id', async () => {
    const existingInquiry = {
      id: 'inq-quick-1',
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      status: 'SOLO_PRECIO',
      version: 1,
    };

    const completedRecord = {
      id: 'inq-quick-1',
      status: 'REGISTRADA',
      customerId: 'cust-1',
      destination: 'Huanta',
      estimatedDays: 3,
      quickCompletedAt: NOW,
      version: 2,
    };

    const inquiries = {
      findById: jest.fn().mockResolvedValue(existingInquiry),
      findCustomerById: jest.fn().mockResolvedValue({
        id: 'cust-1',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        status: 'NORMAL',
      }),
      completeQuick: jest.fn().mockResolvedValue(completedRecord),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-1',
      1,
      { destination: 'Huanta', estimatedDays: 3 },
      'cust-1',
    );

    const res = await handler.execute(command);
    expect(res.id).toBe('inq-quick-1');
    expect(res.status).toBe('REGISTRADA');
    expect(inquiries.completeQuick).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'inq-quick-1',
        customerId: 'cust-1',
        destination: 'Huanta',
        estimatedDays: 3,
        quickCompletedAt: NOW,
      }),
    );
  });

  it('rechaza si la consulta no existe con 404', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue(null),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-missing',
      1,
      { destination: 'Cusco', estimatedDays: 2 },
      'cust-1',
    );

    await expect(handler.execute(command)).rejects.toThrow(NotFoundException);
  });

  it('rechaza si la consulta no está en estado SOLO_PRECIO con 422 INQUIRY_NOT_TRANSITIONABLE', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({
        id: 'inq-1',
        status: 'REGISTRADA',
      }),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-1',
      1,
      { destination: 'Cusco', estimatedDays: 2 },
      'cust-1',
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryNotTransitionableError);
  });

  it('rechaza si el cliente asociado está en semáforo ROJO con 422 CUSTOMER_BLOCKED', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({
        id: 'inq-quick-1',
        status: 'SOLO_PRECIO',
      }),
      findCustomerById: jest.fn().mockResolvedValue({
        id: 'cust-rojo',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        status: 'ROJO',
      }),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-1',
      1,
      { destination: 'Cusco', estimatedDays: 2 },
      'cust-rojo',
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryCustomerRedError);
  });

  it('rechaza días estimados inválidos con 422 INVALID_ESTIMATED_DAYS', async () => {
    const inquiries = {
      findById: jest.fn(),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-1',
      1,
      { destination: 'Cusco', estimatedDays: 0 },
      'cust-1',
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InvalidEstimatedDaysError);
  });

  it('rechaza si falta destino con 400', async () => {
    const inquiries = { findById: jest.fn() } as any;
    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-1',
      1,
      { destination: '', estimatedDays: 3 },
      'cust-1',
    );

    await expect(handler.execute(command)).rejects.toThrow(BadRequestException);
  });

  it('crea prospecto si no se envía customerId', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({
        id: 'inq-quick-2',
        status: 'SOLO_PRECIO',
        version: 1,
      }),
      findCustomerByDocument: jest.fn().mockResolvedValue(null),
      createCustomer: jest.fn().mockResolvedValue({
        id: 'cust-new',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        status: 'NORMAL',
      }),
      completeQuick: jest.fn().mockResolvedValue({
        id: 'inq-quick-2',
        status: 'REGISTRADA',
        customerId: 'cust-new',
      }),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-2',
      1,
      { destination: 'Ayacucho', estimatedDays: 4 },
      undefined,
      {
        fullName: 'Nuevo Prospecto',
        documentType: 'DNI',
        documentNumber: '12345678',
        nationality: 'PERUANO',
      },
    );

    const res = await handler.execute(command);
    expect(res.id).toBe('inq-quick-2');
    expect(inquiries.createCustomer).toHaveBeenCalled();
    expect(inquiries.completeQuick).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cust-new' }),
    );
  });

  it('si el prospecto ya existe como cliente por documento y está activo, vincula el cliente existente sin crear uno nuevo', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({
        id: 'inq-quick-3',
        status: 'SOLO_PRECIO',
        version: 1,
      }),
      findCustomerByDocument: jest.fn().mockResolvedValue({
        id: 'cust-existing-1',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        status: 'NORMAL',
      }),
      createCustomer: jest.fn(),
      completeQuick: jest.fn().mockResolvedValue({
        id: 'inq-quick-3',
        status: 'REGISTRADA',
        customerId: 'cust-existing-1',
      }),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-3',
      1,
      { destination: 'Ayacucho', estimatedDays: 4 },
      undefined,
      {
        fullName: 'Juan Existente',
        documentType: 'DNI',
        documentNumber: '87654321',
        nationality: 'PERUANO',
      },
    );

    const res = await handler.execute(command);
    expect(res.id).toBe('inq-quick-3');
    expect(inquiries.findCustomerByDocument).toHaveBeenCalledWith('DNI', '87654321', COMPANY);
    expect(inquiries.createCustomer).not.toHaveBeenCalled();
    expect(inquiries.completeQuick).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cust-existing-1' }),
    );
  });

  it('si el prospecto ya existe como cliente por documento y está en ROJO, rechaza con 422 CUSTOMER_BLOCKED', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({
        id: 'inq-quick-4',
        status: 'SOLO_PRECIO',
        version: 1,
      }),
      findCustomerByDocument: jest.fn().mockResolvedValue({
        id: 'cust-existing-rojo',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        status: 'ROJO',
      }),
      createCustomer: jest.fn(),
      completeQuick: jest.fn(),
    } as any;

    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CompleteQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'inq-quick-4',
      1,
      { destination: 'Ayacucho', estimatedDays: 4 },
      undefined,
      {
        fullName: 'Malo Maloso',
        documentType: 'DNI',
        documentNumber: '99999999',
        nationality: 'PERUANO',
      },
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryCustomerRedError);
    expect(inquiries.createCustomer).not.toHaveBeenCalled();
    expect(inquiries.completeQuick).not.toHaveBeenCalled();
  });

  it('18-dic-2026: guarda la transmisión pedida al completar la consulta rápida', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue({ id: 'inq-quick-1', organizationId: ORG, operatingCompanyId: COMPANY, branchId: BRANCH, status: 'SOLO_PRECIO', version: 1 }),
      findCustomerById: jest.fn().mockResolvedValue({ id: 'cust-1', organizationId: ORG, operatingCompanyId: COMPANY, status: 'NORMAL' }),
      completeQuick: jest.fn().mockResolvedValue({ id: 'inq-quick-1', status: 'REGISTRADA', version: 2 }),
    } as any;
    const handler = new CompleteQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);

    await handler.execute(
      new CompleteQuickInquiryCommand(UID, COMPANY, BRANCH, 'inq-quick-1', 1, { destination: 'Huanta', estimatedDays: 3, requestedTransmission: 'MANUAL' }, 'cust-1'),
    );

    expect(inquiries.completeQuick).toHaveBeenCalledWith(expect.objectContaining({ requestedTransmission: 'MANUAL' }));
  });
});
