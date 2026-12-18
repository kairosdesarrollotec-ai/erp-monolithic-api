import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateInquiryHandler } from './update-inquiry.handler';
import { UpdateInquiryCommand } from './update-inquiry.command';
import { UpdateInquiryDto } from '../../presentation/http/dto/update-inquiry.dto';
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

  const quoteHandler = { execute: jest.fn() } as any;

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

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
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

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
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

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
    const command = new UpdateInquiryCommand('inq-converted-1', UID, COMPANY, BRANCH);

    await expect(handler.execute(command)).rejects.toBeInstanceOf(InquiryNotTransitionableError);
  });

  it('rechaza edición si la consulta no existe (404 INQUIRY_NOT_FOUND)', async () => {
    const inquiries = {
      findById: jest.fn().mockResolvedValue(null),
    } as any;

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
    const command = new UpdateInquiryCommand('inq-non-existent', UID, COMPANY, BRANCH);

    await expect(handler.execute(command)).rejects.toMatchObject({
      response: { code: 'INQUIRY_NOT_FOUND' },
    });
  });

  it('rechaza si se pasa estimatedDays inválido (menor o igual a cero o no entero)', async () => {
    const inquiries = { findById: jest.fn() } as any;
    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);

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
    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);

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

    const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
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

  describe('T4 (1-dic-2026): borrado de campos opcionales con null explícito', () => {
    it('propaga null explícito para borrar contactName, contactPhone, inquiryDetails, travelStartDate y partySize y deja ausentes como undefined', async () => {
      const existingInquiry = {
        id: 'inq-1',
        organizationId: ORG,
        operatingCompanyId: COMPANY,
        branchId: BRANCH,
        status: 'REGISTRADA',
        version: 1,
        destination: 'Ica',
        estimatedDays: 3,
        contactName: 'Juan',
        contactPhone: '999888777',
        inquiryDetails: 'Detalle previo',
        travelStartDate: new Date('2026-12-10T00:00:00Z'),
        partySize: 4,
      };

      const inquiries = {
        findById: jest.fn().mockResolvedValue(existingInquiry),
        update: jest.fn().mockResolvedValue({
          ...existingInquiry,
          contactName: null,
          contactPhone: null,
          inquiryDetails: null,
          travelStartDate: null,
          partySize: null,
          version: 2,
        }),
      } as any;

      const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
      await handler.execute(
        new UpdateInquiryCommand(
          'inq-1',
          UID,
          COMPANY,
          BRANCH,
          1,
          { travelStartDate: null, partySize: null },
          undefined,
          undefined,
          null,
          null,
          null,
        ),
      );

      expect(inquiries.update).toHaveBeenCalledWith(
        expect.objectContaining({
          travelStartDate: null,
          partySize: null,
          contactName: null,
          contactPhone: null,
          inquiryDetails: null,
          destination: undefined,
          estimatedDays: undefined,
        }),
      );
    });

    it('rechaza destination=null (400 DESTINATION_REQUIRED) y estimatedDays=null (InvalidEstimatedDaysError) en handler', async () => {
      const inquiries = { findById: jest.fn() } as any;
      const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);

      await expect(
        handler.execute(
          new UpdateInquiryCommand('inq-1', UID, COMPANY, BRANCH, undefined, { destination: null as any }),
        ),
      ).rejects.toMatchObject({ response: { code: 'DESTINATION_REQUIRED' } });

      await expect(
        handler.execute(
          new UpdateInquiryCommand('inq-1', UID, COMPANY, BRANCH, undefined, { estimatedDays: null as any }),
        ),
      ).rejects.toBeInstanceOf(InvalidEstimatedDaysError);
    });

    it('UpdateInquiryDto acepta null en los 5 campos opcionales y rechaza null en destination y estimatedDays', async () => {
      const validNulls = plainToInstance(UpdateInquiryDto, {
        companyId: '11111111-1111-4111-8111-111111111111',
        branchId: '22222222-2222-4222-8222-222222222222',
        contactName: null,
        contactPhone: null,
        inquiryDetails: null,
        travelStartDate: null,
        partySize: null,
      });
      expect(await validate(validNulls)).toHaveLength(0);

      const invalidNulls = plainToInstance(UpdateInquiryDto, {
        companyId: '11111111-1111-4111-8111-111111111111',
        branchId: '22222222-2222-4222-8222-222222222222',
        destination: null,
        estimatedDays: null,
      });
      const errors = await validate(invalidNulls);
      const props = errors.map((e) => e.property).sort();
      expect(props).toEqual(['destination', 'estimatedDays']);
    });
  });
  describe('F4 - recotizacion al cambiar dias', () => {
    const base = {
      id: 'inq-q',
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      branchId: BRANCH,
      destination: 'Ica',
      version: 3,
    };
    const quotation = { id: 'q1', vehicleId: 'veh-1', destination: 'Ica', estimatedDays: 2, plan: 'PLUS' };

    it('COTIZADA con dias nuevos -> recotiza con el mismo vehiculo y plan sobre la version nueva', async () => {
      const existing = { ...base, status: 'COTIZADA', estimatedDays: 2, quotations: [quotation] };
      const updated = { ...base, status: 'COTIZADA', estimatedDays: 5, version: 4, quotations: [quotation] };
      const requoted = { ...updated, version: 5, quotations: [{ ...quotation, id: 'q2', estimatedDays: 5 }] };
      const inquiries = {
        findById: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue(updated),
      } as any;
      quoteHandler.execute.mockResolvedValue(requoted);

      const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
      const result = await handler.execute(
        new UpdateInquiryCommand('inq-q', UID, COMPANY, BRANCH, 3, { estimatedDays: 5 }, 'WHATSAPP'),
      );

      expect(result).toBe(requoted);
      const cmd = quoteHandler.execute.mock.calls[0][0];
      expect(cmd).toMatchObject({
        id: 'inq-q',
        expectedVersion: 4,
        vehicleId: 'veh-1',
        destination: 'Ica',
        estimatedDays: 5,
        plan: 'PLUS',
      });
    });

    it('REGISTRADA (sin cotizacion) o sin cambio de dias -> no recotiza', async () => {
      const existing = { ...base, status: 'REGISTRADA', estimatedDays: 2, quotations: [] };
      const inquiries = {
        findById: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({ ...existing, estimatedDays: 4, version: 4 }),
      } as any;
      const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
      await handler.execute(new UpdateInquiryCommand('inq-q', UID, COMPANY, BRANCH, 3, { estimatedDays: 4 }, 'WHATSAPP'));

      const cotizada = { ...existing, status: 'COTIZADA', quotations: [quotation] };
      inquiries.findById.mockResolvedValue(cotizada);
      inquiries.update.mockResolvedValue({ ...cotizada, version: 4 });
      await handler.execute(new UpdateInquiryCommand('inq-q', UID, COMPANY, BRANCH, 3, { destination: 'Nazca' }, 'WHATSAPP'));

      expect(quoteHandler.execute).not.toHaveBeenCalled();
    });
  });

  describe('18-dic-2026: transmisión pedida', () => {
    const existing = { id: 'inq-1', organizationId: ORG, operatingCompanyId: COMPANY, branchId: BRANCH, status: 'REGISTRADA', version: 1 };
    const run = async (snapshot?: { requestedTransmission?: 'MANUAL' | 'AUTOMATIC' | null }) => {
      const inquiries = {
        findById: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockResolvedValue({ ...existing, version: 2 }),
      } as any;
      const handler = new UpdateInquiryHandler(inquiries, workContext, matrixAuth, quoteHandler);
      await handler.execute(new UpdateInquiryCommand('inq-1', UID, COMPANY, BRANCH, 1, snapshot));
      return inquiries.update.mock.calls[0][0];
    };

    it('envía requestedTransmission al repositorio', async () => {
      expect(await run({ requestedTransmission: 'AUTOMATIC' })).toEqual(expect.objectContaining({ requestedTransmission: 'AUTOMATIC' }));
    });

    it('null explícito lo deja como indistinto', async () => {
      expect((await run({ requestedTransmission: null })).requestedTransmission).toBeNull();
    });

    it('ausente no lo toca (undefined)', async () => {
      expect((await run({})).requestedTransmission).toBeUndefined();
    });

    it('el DTO acepta MANUAL, AUTOMATIC y null, y rechaza otros valores', async () => {
      // Solo interesa la validación del campo nuevo (companyId/branchId de este spec no son UUID reales).
      const check = async (value: unknown) =>
        (
          await validate(
            plainToInstance(UpdateInquiryDto, { companyId: COMPANY, branchId: BRANCH, requestedTransmission: value }),
            { whitelist: true },
          )
        ).filter((e) => e.property === 'requestedTransmission');
      expect(await check('MANUAL')).toHaveLength(0);
      expect(await check('AUTOMATIC')).toHaveLength(0);
      expect(await check(null)).toHaveLength(0);
      expect((await check('CVT')).map((e) => e.property)).toEqual(['requestedTransmission']);
    });
  });
});
