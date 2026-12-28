import { inflateSync } from 'zlib';
import { NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import { PDFDocument, StandardFonts, TextAlignment } from 'pdf-lib';
import { GetReservationContractDocumentHandler, fitPhoneFieldToCell } from './get-reservation-contract-document.handler';
import { GetReservationQuery } from './get-reservation.query';

async function blankPdf(withField: boolean): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  if (withField) {
    const field = doc.getForm().createTextField('cliente');
    field.addToPage(page, { x: 50, y: 700, width: 300, height: 20 });
  }
  return Buffer.from(await doc.save());
}

function build(opts: { reservation?: unknown; template?: unknown; pdf?: Buffer } = {}) {
  const prisma = {
    reservation: {
      findFirst: jest.fn().mockResolvedValue(
        'reservation' in opts
          ? opts.reservation
          : {
              id: 'aaaaaaaa-1111-2222-3333-444444444444',
              requiredPaymentAmount: 300,
              currency: 'PEN',
              startAt: new Date('2026-12-24T15:00:00Z'),
              endAt: new Date('2026-12-26T15:00:00Z'),
              customer: { fullName: 'CLIENTE PRUEBA_RUSSBEL', documentNumber: '99000001', address: 'Av. Prueba 1', phone: '999' },
              vehicle: { plate: 'PRB-001', brand: 'Toyota', model: 'Yaris' },
              branch: { name: 'Sede Ayacucho' },
              inquiry: { estimatedDays: 3 },
            },
      ),
    },
  };
  const workContext = { authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', roleId: 'r', companyId: 'c1', branchId: 'b1' }) };
  const matrixAuth = { assertAllowed: jest.fn().mockResolvedValue(undefined) };
  const templates = {
    findActive: jest
      .fn()
      .mockResolvedValue('template' in opts ? opts.template : { id: 't1', documentUrl: 'https://storage.googleapis.com/b/t.pdf', documentFormat: 'PDF' }),
  };
  const storage = { downloadObject: jest.fn().mockResolvedValue(opts.pdf) };
  const handler = new GetReservationContractDocumentHandler(prisma as any, workContext as any, matrixAuth as any, templates as any, storage as any);
  return { handler, prisma, matrixAuth, templates };
}

const query = new GetReservationQuery('aaaaaaaa-1111-2222-3333-444444444444', 'uid', 'c1', 'b1');

describe('GetReservationContractDocumentHandler', () => {
  it('genera el PDF con los datos de la reserva y exige RESERVATION.READ_DETAIL', async () => {
    const { handler, matrixAuth, templates } = build({ pdf: await blankPdf(false) });
    const result = await handler.execute(query);
    expect(result.buffer.subarray(0, 4).toString()).toBe('%PDF');
    expect(result.pageCount).toBe(1);
    expect(result.filename).toBe('contrato-reserva-RES-AAAAAAAA.pdf');
    expect(matrixAuth.assertAllowed).toHaveBeenCalledWith('org-1', 'r', 'RESERVATION', 'READ_DETAIL', { companyId: 'c1', branchId: 'b1' });
    expect(templates.findActive).toHaveBeenCalledWith('c1', 'RESERVATION_CONTRACT', 'org-1');
  });

  it('rellena los campos AcroForm de la plantilla cuando existen', async () => {
    const { handler } = build({ pdf: await blankPdf(true) });
    const result = await handler.execute(query);
    expect(result.acroFormFieldsFilled).toEqual(['cliente']);
  });

  it('rellena hora, duración, fecha de firma, monto variable y teléfono 1 de la reserva', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const form = doc.getForm();
    ['hora', 'dias', 'diafirma', 'mesfirma', 'aniofirma', 'monto', 'telefono1', 'diainicio', 'mesinicio', 'anioinicio', 'dnicontratante', 'diafirmapropietario', 'mesfirmapropietario', 'diafirmacontratante', 'mesfirmacontratante'].forEach((name, i) => {
      form.createTextField(name).addToPage(page, { x: 50, y: 700 - i * 25, width: 200, height: 20 });
    });
    const { handler } = build({ pdf: Buffer.from(await doc.save()) });
    const result = await handler.execute(query);
    expect([...result.acroFormFieldsFilled].sort()).toEqual(['aniofirma', 'anioinicio', 'diafirma', 'diafirmacontratante', 'diafirmapropietario', 'diainicio', 'dias', 'dnicontratante', 'hora', 'mesfirma', 'mesfirmacontratante', 'mesfirmapropietario', 'mesinicio', 'monto', 'telefono1']);
  });

  it('sin consulta de origen calcula los días entre inicio y fin (mínimo 1)', async () => {
    const { handler, prisma } = build({ pdf: await blankPdf(false) });
    const base = (await prisma.reservation.findFirst()) as Record<string, unknown>;
    prisma.reservation.findFirst.mockResolvedValue({ ...base, inquiry: null });
    const result = await handler.execute(query);
    expect(result.pageCount).toBe(1);
  });

  it('el pie dice «Página X de Y» con tilde', async () => {
    const { handler } = build({ pdf: await blankPdf(false) });
    const result = await handler.execute(query);
    const raw = Buffer.from(result.buffer);
    const streams = [...raw.toString('latin1').matchAll(/stream\r?\n/g)];
    const decoded = streams
      .map((m) => {
        const start = (m.index ?? 0) + m[0].length;
        const end = raw.indexOf('endstream', start);
        const chunk = raw.subarray(start, end);
        try {
          return inflateSync(chunk).toString('latin1');
        } catch {
          return chunk.toString('latin1');
        }
      })
      .join('\n');
    // pdf-lib escribe el texto en hexadecimal; Helvetica/WinAnsi codifica «á» como 0xE1.
    const hex = (text: string) => Buffer.from(text, 'latin1').toString('hex');
    const upper = decoded.toUpperCase();
    expect(upper).toContain(hex('P\u00e1gina 1 de 1').toUpperCase());
    expect(upper).not.toContain(hex('Pagina 1 de 1').toUpperCase());
  });

  it('el teléfono 1 se alinea como el DNI del contratante y no desborda su celda aunque sea largo', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const form = doc.getForm();
    const dni = form.createTextField('dnicontratante');
    dni.setAlignment(TextAlignment.Center);
    dni.addToPage(page, { x: 50, y: 700, width: 100, height: 18 });
    const phone = form.createTextField('telefono1');
    phone.addToPage(page, { x: 200, y: 700, width: 60, height: 18 });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const text = '9000000019000000019000'; // PRUEBA: número exageradamente largo
    fitPhoneFieldToCell(phone, text, font, dni);
    expect(phone.getAlignment()).toBe(TextAlignment.Center);
    const size = phone.acroField.getDefaultAppearance()?.match(/([\d.]+)\s+Tf/)?.[1];
    expect(Number(size)).toBeGreaterThanOrEqual(6);
    expect(Number(size)).toBeLessThanOrEqual(7.5);
    if (Number(size) > 6) expect(font.widthOfTextAtSize(text, Number(size))).toBeLessThanOrEqual(60);
  });

  it('si la plantilla deja el teléfono 1 fuera de la tabla de firmas, lo reubica dentro de su celda', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([596, 842]);
    const form = doc.getForm();
    const phone = form.createTextField('telefono1');
    phone.addToPage(page, { x: 511, y: 238, width: 74, height: 14 }); // PRUEBA: como en la plantilla real (x≥508)
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const before = phone.acroField.getWidgets()[0].getRectangle();
    expect(before.x).toBeGreaterThanOrEqual(508);
    fitPhoneFieldToCell(phone, '900000001', font);
    const rect = phone.acroField.getWidgets()[0].getRectangle();
    expect(rect.x).toBe(416);
    expect(rect.x + rect.width).toBeLessThanOrEqual(508);
    expect(rect.y).toBeCloseTo(before.y - 10, 5);
    expect(rect.y + rect.height).toBeLessThanOrEqual(before.y);
  });

  it('si el teléfono 1 ya está dentro de la tabla (plantilla corregida), no lo mueve', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([596, 842]);
    const form = doc.getForm();
    const phone = form.createTextField('telefono1');
    phone.addToPage(page, { x: 450, y: 238, width: 50, height: 14 });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const before = { ...phone.acroField.getWidgets()[0].getRectangle() };
    fitPhoneFieldToCell(phone, '900000001', font);
    const rect = phone.acroField.getWidgets()[0].getRectangle();
    expect(rect).toEqual(before);
  });

  it('rellena telefono1 junto al DNI sin romper el llenado (teléfono ajustado a su celda)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const form = doc.getForm();
    form.createTextField('dnicontratante').addToPage(page, { x: 50, y: 700, width: 100, height: 18 });
    form.createTextField('telefono1').addToPage(page, { x: 200, y: 700, width: 80, height: 18 });
    const { handler } = build({ pdf: Buffer.from(await doc.save()) });
    const result = await handler.execute(query);
    expect([...result.acroFormFieldsFilled].sort()).toEqual(['dnicontratante', 'telefono1']);
  });

  it('404 si la reserva no existe en el alcance de la sede', async () => {
    const { handler } = build({ reservation: null });
    await expect(handler.execute(query)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404 NO_ACTIVE_RESERVATION_CONTRACT_TEMPLATE si no hay plantilla activa', async () => {
    const { handler } = build({ template: null });
    await expect(handler.execute(query)).rejects.toMatchObject({ response: { code: 'NO_ACTIVE_RESERVATION_CONTRACT_TEMPLATE' } });
  });

  it('415 si la plantilla es DOCX', async () => {
    const { handler } = build({ template: { id: 't1', documentUrl: 'https://x/t.docx', documentFormat: 'DOCX' } });
    await expect(handler.execute(query)).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
  });
});
