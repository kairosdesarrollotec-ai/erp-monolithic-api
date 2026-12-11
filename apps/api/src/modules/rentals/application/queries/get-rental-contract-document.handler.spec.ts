import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { GetRentalContractDocumentHandler } from './get-rental-contract-document.handler';
import { GetRentalContractDocumentQuery } from './get-rental-contract-document.query';

async function buildSamplePdf(pageCount = 2, withAcroForm = false): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  if (withAcroForm) {
    const form = doc.getForm();
    const customerField = form.createTextField('customerName');
    customerField.addToPage(doc.getPages()[0], { x: 50, y: 700, width: 200, height: 20 });
    const plateField = form.createTextField('placa');
    plateField.addToPage(doc.getPages()[0], { x: 50, y: 660, width: 120, height: 20 });
  }
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

describe('GetRentalContractDocumentHandler (API-1 / T2a - pdf-lib)', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const COMP = '22222222-2222-4222-8222-222222222222';
  const BRANCH = '33333333-3333-4333-8333-333333333333';
  const RENTAL_ID = '44444444-4444-4444-8444-444444444444';
  const UID = 'uid-front-1';

  const fixedNow = new Date('2026-12-02T15:30:00.000Z'); // 10:30 America/Lima

  const baseRental = {
    id: RENTAL_ID,
    organizationId: ORG,
    operatingCompanyId: COMP,
    branchId: BRANCH,
    startAt: new Date('2026-12-02T15:00:00.000Z'),
    expectedEndAt: new Date('2026-12-05T15:00:00.000Z'),
    customer: {
      fullName: 'Juan Pérez QA',
      documentType: 'DNI',
      documentNumber: '44556677',
      address: 'Av. Perú 123',
      phone: '999888777',
    },
    vehicle: {
      plate: 'ABC-123',
      brand: 'Kia',
      model: 'Rio',
    },
    branch: { name: 'Casa Principal' },
    deposit: { originalAmount: 500, currency: 'PEN' },
    contract: {
      id: 'cont-1',
      status: 'SIGNED',
      contractVariant: 'NATURAL_NO_DRIVER',
      correlativeNumber: 'CASA-000001',
      printCount: 0,
      isVoided: false,
    },
  };

  function buildDeps(options: {
    rental?: any;
    template?: any;
    pdfBuffer?: Buffer;
    downloadError?: Error;
  } = {}) {
    const prisma = {
      rental: {
        findFirst: jest.fn().mockResolvedValue('rental' in options ? options.rental : baseRental),
      },
    } as any;
    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: ORG,
        companyId: COMP,
        branchId: BRANCH,
        roleId: 'role-front',
      }),
    } as any;
    const matrixAuth = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    } as any;
    const defaultTemplate = {
      id: 'tpl-1',
      version: 2,
      documentFormat: 'PDF',
      documentUrl: 'https://storage.googleapis.com/kairos-privado/templates/c1/contract.pdf',
    };
    const templateResolver = {
      resolve: jest.fn().mockResolvedValue({
        template: 'template' in options ? options.template : defaultTemplate,
        requestedType: 'RENTAL_CONTRACT_NATURAL',
        fallbackUsed: false,
      }),
    } as any;
    const templateStorage = {
      downloadObject: options.downloadError
        ? jest.fn().mockRejectedValue(options.downloadError)
        : jest.fn().mockResolvedValue(options.pdfBuffer),
    } as any;
    const auditRepository = {
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
    } as any;
    const clock = { now: jest.fn().mockReturnValue(fixedNow) } as any;

    const handler = new GetRentalContractDocumentHandler(
      prisma,
      workContext,
      matrixAuth,
      templateResolver,
      templateStorage,
      auditRepository,
      clock,
      [0, 0],
    );
    return { prisma, templateResolver, templateStorage, auditRepository, handler };
  }

  it('genera PDF válido con correlativo, paginación y AcroForm rellenado sin incrementar printCount y auditando descarga', async () => {
    const samplePdf = await buildSamplePdf(2, true);
    const { handler, auditRepository } = buildDeps({ pdfBuffer: samplePdf });

    const res = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));

    expect(res.filename).toBe('contrato-CASA-000001.pdf');
    expect(res.pageCount).toBe(2);
    expect(res.isDraft).toBe(false);
    expect(res.isReprint).toBe(false);
    expect(res.correlativeNumber).toBe('CASA-000001');
    expect(res.acroFormFieldsFilled).toEqual(['customerName', 'placa']);
    expect(res.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');

    const loaded = await PDFDocument.load(res.buffer);
    expect(loaded.getPageCount()).toBe(2);
    expect(auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        rentalId: RENTAL_ID,
        changes: expect.objectContaining({
          correlativeNumber: 'CASA-000001',
          isDraft: false,
          isReprint: false,
          pageCount: 2,
          acroFormFieldsFilledCount: 2,
        }),
      }),
    );
  });

  it('marca BORRADOR cuando el contrato aún no está formalizado', async () => {
    const samplePdf = await buildSamplePdf(1, false);
    const { handler } = buildDeps({
      pdfBuffer: samplePdf,
      rental: { ...baseRental, contract: null },
    });

    const res = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));

    expect(res.isDraft).toBe(true);
    expect(res.isReprint).toBe(false);
    expect(res.acroFormFieldsFilled).toEqual([]);
    const loaded = await PDFDocument.load(res.buffer);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('marca REIMPRESIÓN cuando el contrato ya fue impreso (printCount > 0)', async () => {
    const samplePdf = await buildSamplePdf(2, false);
    const { handler } = buildDeps({
      pdfBuffer: samplePdf,
      rental: {
        ...baseRental,
        contract: { ...baseRental.contract, printCount: 2 },
      },
    });

    const res = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));

    expect(res.isDraft).toBe(false);
    expect(res.isReprint).toBe(true);
    expect(res.pageCount).toBe(2);
  });

  it('verifica ambos caminos de plantilla: PDF fixture CON campos AcroForm vs. PDF fixture SIN campos AcroForm', async () => {
    // 1) Fixture CON campos AcroForm (reconocidos, no reconocidos y checkbox)
    const withFieldsDoc = await PDFDocument.create();
    const p1 = withFieldsDoc.addPage([595, 842]);
    const form = withFieldsDoc.getForm();
    const recognizedNames = [
      'customer_name',
      'DNI',
      'placa',
      'marca',
      'modelo',
      'fecha_inicio',
      'fecha_fin',
      'garantía',
      'correlativo',
    ];
    recognizedNames.forEach((fieldName, idx) => {
      const tf = form.createTextField(fieldName);
      tf.addToPage(p1, { x: 40, y: 740 - idx * 30, width: 220, height: 18 });
    });
    const unknownText = form.createTextField('campo_no_reconocido');
    unknownText.addToPage(p1, { x: 40, y: 400, width: 150, height: 18 });
    const checkbox = form.createCheckBox('acepta_terminos');
    checkbox.addToPage(p1, { x: 40, y: 360, width: 14, height: 14 });
    const withFieldsBuffer = Buffer.from(await withFieldsDoc.save());

    const withFieldsDeps = buildDeps({ pdfBuffer: withFieldsBuffer });
    const withFieldsRes = await withFieldsDeps.handler.execute(
      new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH),
    );
    expect(withFieldsRes.acroFormFieldsFilled).toEqual(recognizedNames);
    expect(withFieldsRes.acroFormFieldsFilled).not.toContain('campo_no_reconocido');
    expect(withFieldsRes.acroFormFieldsFilled).not.toContain('acepta_terminos');
    // form.flatten() deja el PDF sin campos editables residuales
    const flattenedDoc = await PDFDocument.load(withFieldsRes.buffer);
    expect(flattenedDoc.getForm().getFields()).toHaveLength(0);
    expect(withFieldsDeps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        changes: expect.objectContaining({ acroFormFieldsFilledCount: recognizedNames.length }),
      }),
    );

    // 2) Fixture SIN campos AcroForm: no inventa coordenadas y estampa solo encabezado/paginación/marcas
    const withoutFieldsBuffer = await buildSamplePdf(2, false);
    const withoutFieldsDeps = buildDeps({ pdfBuffer: withoutFieldsBuffer });
    const withoutFieldsRes = await withoutFieldsDeps.handler.execute(
      new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH),
    );
    expect(withoutFieldsRes.acroFormFieldsFilled).toEqual([]);
    expect(withoutFieldsRes.pageCount).toBe(2);
    expect(withoutFieldsRes.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
    expect(withoutFieldsDeps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        changes: expect.objectContaining({ acroFormFieldsFilledCount: 0 }),
      }),
    );
  });

  it('responde 409 CONTRACT_VOIDED si el contrato está anulado', async () => {
    const { handler } = buildDeps({
      rental: {
        ...baseRental,
        contract: { ...baseRental.contract, isVoided: true },
      },
    });

    await expect(
      handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH)),
    ).rejects.toThrow(ConflictException);
  });

  it('responde 415 CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED si la plantilla activa es DOCX', async () => {
    const { handler, templateStorage } = buildDeps({
      template: {
        id: 'tpl-docx',
        version: 1,
        documentFormat: 'DOCX',
        documentUrl: 'https://storage.googleapis.com/kairos-privado/templates/c1/contract.docx',
      },
    });

    await expect(
      handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH)),
    ).rejects.toMatchObject({
      status: 415,
      response: { code: 'CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED' },
    });
    expect(templateStorage.downloadObject).not.toHaveBeenCalled();
  });

  it('responde 404 NO_ACTIVE_CONTRACT_TEMPLATE si no hay plantilla activa', async () => {
    const { handler } = buildDeps({ template: null });

    await expect(
      handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH)),
    ).rejects.toMatchObject({
      status: 404,
      response: { code: 'NO_ACTIVE_CONTRACT_TEMPLATE' },
    });
    expect(NotFoundException).toBeDefined();
  });

  it('responde 502 CONTRACT_TEMPLATE_STORAGE_ERROR sin exponer el bucket si GCS falla', async () => {
    const { handler } = buildDeps({
      downloadError: new Error('GCS error on bucket kairos-privado-secret'),
    });

    await expect(
      handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH)),
    ).rejects.toMatchObject({
      status: 502,
      response: {
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
      },
    });

    try {
      await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));
    } catch (err: any) {
      expect(err).toBeInstanceOf(BadGatewayException);
      expect(JSON.stringify(err.getResponse())).not.toContain('kairos-privado-secret');
      expect(err.getResponse()).toMatchObject({ retryable: true });
    }
    expect(UnsupportedMediaTypeException).toBeDefined();
  });

  it('A7 (Hallazgo 1): reintenta de forma acotada ante fallo transitorio de GCS y responde PDF válido sin fallar', async () => {
    const samplePdf = await buildSamplePdf(2, false);
    const { handler, templateStorage } = buildDeps({ pdfBuffer: samplePdf });
    templateStorage.downloadObject
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockRejectedValueOnce(new Error('ETIMEDOUT'))
      .mockResolvedValueOnce(samplePdf);

    const res = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));

    expect(templateStorage.downloadObject).toHaveBeenCalledTimes(3);
    expect(res.pageCount).toBe(2);
    expect(res.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
  });

  it('A7 (Hallazgo 1): reutiliza caché por contrato+versión e invalida cuando cambia printCount/versión', async () => {
    const samplePdf = await buildSamplePdf(1, false);
    const { handler, prisma, templateStorage, auditRepository } = buildDeps({ pdfBuffer: samplePdf });

    const first = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));
    const second = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));

    expect(templateStorage.downloadObject).toHaveBeenCalledTimes(1);
    expect(second.buffer.equals(first.buffer)).toBe(true);
    expect(auditRepository.recordRentalEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        changes: expect.objectContaining({ cacheHit: true }),
      }),
    );

    // Al cambiar printCount (reimpresión), se regenera con marca REIMPRESIÓN (reutilizando caché de plantilla)
    prisma.rental.findFirst.mockResolvedValueOnce({
      ...baseRental,
      contract: { ...baseRental.contract, printCount: 1 },
    });
    const reprinted = await handler.execute(new GetRentalContractDocumentQuery(RENTAL_ID, UID, COMP, BRANCH));
    expect(reprinted.isReprint).toBe(true);
    expect(templateStorage.downloadObject).toHaveBeenCalledTimes(1);
    expect(auditRepository.recordRentalEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        changes: expect.objectContaining({ cacheHit: false, isReprint: true }),
      }),
    );
  });
});
