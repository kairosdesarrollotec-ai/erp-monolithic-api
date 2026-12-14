import { BadRequestException } from '@nestjs/common';
import { CreateQuickInquiryHandler } from './create-quick-inquiry.handler';
import { CreateQuickInquiryCommand } from './create-quick-inquiry.command';
import { InquiryCustomerRedError } from '../../domain/inquiry-errors';
import { BRANCH, COMPANY, ORG } from '../../testing/inquiry-test-fixtures';

describe('CreateQuickInquiryHandler (Fase 2 Ítem F)', () => {
  const UID = 'uid-front-1';
  const NOW = new Date('2026-11-20T10:00:00Z');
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

  it('SC-INQ-01: registra consulta rápida en SOLO_PRECIO exitosamente con WhatsApp', async () => {
    const createdRecord = {
      id: 'inq-quick-1',
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      customerId: null,
      channel: 'WHATSAPP',
      status: 'SOLO_PRECIO',
      contactName: 'Carlos Prospecto',
      contactPhone: '+51999888777',
      inquiryDetails: 'Preguntó precio de Yaris por 3 días para viajar a Huanta',
      createdAt: NOW,
    };

    const inquiries = {
      findCustomerByPhone: jest.fn().mockResolvedValue(null),
      createQuick: jest.fn().mockResolvedValue(createdRecord),
    } as any;

    const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CreateQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'WHATSAPP',
      '999888777',
      'Preguntó precio de Yaris por 3 días para viajar a Huanta',
      'Carlos Prospecto',
      NOW,
    );

    const res = await handler.execute(command);
    expect(res.id).toBe('inq-quick-1');
    expect(res.status).toBe('SOLO_PRECIO');
    expect(inquiries.createQuick).toHaveBeenCalledWith(
      expect.objectContaining({
        contactPhone: '+51999888777',
        channel: 'WHATSAPP',
        inquiryDetails: 'Preguntó precio de Yaris por 3 días para viajar a Huanta',
      }),
    );
  });

  it('SC-INQ-02: rechaza con 422 CUSTOMER_BLOCKED cuando el teléfono pertenece a cliente en semáforo ROJO', async () => {
    const inquiries = {
      findCustomerByPhone: jest.fn().mockResolvedValue({
        id: 'cust-rojo',
        fullName: 'Cliente Bloqueado',
        status: 'ROJO',
      }),
      createQuick: jest.fn(),
    } as any;

    const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CreateQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'WHATSAPP',
      '+51999111222',
      'Preguntó tarifas',
    );

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryCustomerRedError);
    expect(inquiries.createQuick).not.toHaveBeenCalled();
  });

  it('rechaza fecha futura con 400 FUTURE_DATE_NOT_ALLOWED', async () => {
    const inquiries = {
      findCustomerByPhone: jest.fn().mockResolvedValue(null),
      createQuick: jest.fn(),
    } as any;

    const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const futureDate = new Date('2026-11-21T10:00:00Z');
    const command = new CreateQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'WHATSAPP',
      '999888777',
      'Preguntó tarifas',
      'Ana',
      futureDate,
    );

    await expect(handler.execute(command)).rejects.toThrow(BadRequestException);
    expect(inquiries.createQuick).not.toHaveBeenCalled();
  });

  it('acepta fecha pasada sin error', async () => {
    const pastDate = new Date('2026-11-19T10:00:00Z');
    const inquiries = {
      findCustomerByPhone: jest.fn().mockResolvedValue(null),
      createQuick: jest.fn().mockResolvedValue({ id: 'inq-past', status: 'SOLO_PRECIO' }),
    } as any;

    const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CreateQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'LLAMADA',
      '999888777',
      'Llamó ayer preguntando precios',
      'Pedro',
      pastDate,
    );

    const res = await handler.execute(command);
    expect(res.id).toBe('inq-past');
    expect(inquiries.createQuick).toHaveBeenCalledWith(
      expect.objectContaining({
        inquiryDate: pastDate,
        channel: 'LLAMADA',
      }),
    );
  });

  it('rechaza canales no permitidos para registro rápido (ej. PRESENCIAL)', async () => {
    const inquiries = {
      findCustomerByPhone: jest.fn(),
      createQuick: jest.fn(),
    } as any;

    const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);
    const command = new CreateQuickInquiryCommand(
      UID,
      COMPANY,
      BRANCH,
      'PRESENCIAL' as any,
      '999888777',
      'Preguntó en oficina',
    );

    await expect(handler.execute(command)).rejects.toThrow(BadRequestException);
  });

  it('rechaza cuando el teléfono o los detalles están vacíos', async () => {
    const inquiries = { findCustomerByPhone: jest.fn(), createQuick: jest.fn() } as any;
    const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);

    await expect(
      handler.execute(new CreateQuickInquiryCommand(UID, COMPANY, BRANCH, 'WHATSAPP', '', 'Detalle')),
    ).rejects.toThrow(BadRequestException);

    await expect(
      handler.execute(new CreateQuickInquiryCommand(UID, COMPANY, BRANCH, 'WHATSAPP', '999888777', '   ')),
    ).rejects.toThrow(BadRequestException);
  });
  it.each(['OFICINA', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK'] as const)(
    'acepta el canal nuevo %s en el registro rápido',
    async (channel) => {
      const inquiries = {
        findCustomerByPhone: jest.fn().mockResolvedValue(null),
        createQuick: jest.fn().mockResolvedValue({
          id: 'inq-quick-canal',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          customerId: null,
          channel,
          status: 'SOLO_PRECIO',
          contactName: null,
          contactPhone: '+51999888777',
          inquiryDetails: 'Preguntó precio',
          createdAt: NOW,
        }),
      } as any;
      const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);

      await handler.execute(
        new CreateQuickInquiryCommand(UID, COMPANY, BRANCH, channel, '999888777', 'Preguntó precio'),
      );

      expect(inquiries.createQuick).toHaveBeenCalledWith(expect.objectContaining({ channel }));
    },
  );

  it.each(['WEB', 'REDES', 'PRESENCIAL', 'CORREO'])(
    'rechaza el canal %s en el registro rápido',
    async (channel) => {
      const inquiries = { findCustomerByPhone: jest.fn(), createQuick: jest.fn() } as any;
      const handler = new CreateQuickInquiryHandler(inquiries, workContext, matrixAuth, clock);

      await expect(
        handler.execute(
          new CreateQuickInquiryCommand(UID, COMPANY, BRANCH, channel as any, '999888777', 'Detalle'),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(inquiries.createQuick).not.toHaveBeenCalled();
    },
  );
});
