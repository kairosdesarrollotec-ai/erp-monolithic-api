import { BadGatewayException, Injectable, Logger, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import { PDFDocument, PDFFont, PDFTextField, StandardFonts, TextAlignment, rgb } from 'pdf-lib';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { formatLimaDMY, formatLimaDateTime } from '../../../../common/time/lima-time';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TemplateRepositoryPort } from '../../../templates/application/ports/template-repository.port';
import { TemplateStoragePort } from '../../../templates/application/ports/template-storage.port';
import { GetReservationQuery } from './get-reservation.query';

export interface ReservationContractDocumentResult {
  buffer: Buffer;
  filename: string;
  pageCount: number;
  acroFormFieldsFilled: string[];
}

const RESERVATION_CONTRACT_TEMPLATE_TYPE = 'RESERVATION_CONTRACT';

function normalizeAcroFieldName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
}

/** pdf-lib StandardFonts (WinAnsi) no admite todos los caracteres; se reemplazan los problemáticos. */
function pdfSafe(text: string): string {
  return text.replace(/[\u2212\u2013\u2014]/g, '-').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');
}

/** Campos de teléfono de la tabla de firmas: se alinean con el DNI del contratante y quedan dentro de su celda. */
const PHONE_FIELD_KEYS = new Set(['telefono1', 'telefono', 'customerphone']);
const PHONE_ALIGNMENT_REFERENCE_KEYS = ['dnicontratante', 'dni'];
const PHONE_MAX_FONT_SIZE = 7.5;
const PHONE_MIN_FONT_SIZE = 6;
const PHONE_CELL_PADDING = 2;
/**
 * Geometría de la plantilla VR-GA-CR-PN-V3-VS.03 (pt, origen abajo-izquierda): el borde derecho de la tabla de firmas
 * está en x=508 y la celda «TELÉFONO1:» casi no deja espacio al lado de su etiqueta, así que el campo de la plantilla
 * quedó fuera de la tabla (x≥511). Si el campo está fuera, se reubica dentro de la celda, en el espacio entre
 * «TELÉFONO1:» y «TELÉFONO2:». Si la plantilla se corrige y el campo ya está dentro, no se mueve.
 */
const SIGNATURE_TABLE_RIGHT_EDGE = 508;
const PHONE_CELL_VALUE_X = 416;
const PHONE_CELL_VALUE_WIDTH = 90;
const PHONE_CELL_VALUE_HEIGHT = 9.5;
const PHONE_CELL_VALUE_SHIFT_DOWN = 10;

/**
 * Deja el valor de un teléfono dentro de su celda: toma la alineación del campo de referencia (DNI), reubica el campo
 * si la plantilla lo dejó fuera de la tabla y reduce el tamaño de letra hasta que el texto quepa en su ancho.
 */
export function fitPhoneFieldToCell(field: PDFTextField, text: string, font: PDFFont, reference?: PDFTextField): void {
  if (reference) {
    try {
      field.setAlignment(reference.getAlignment());
    } catch {
      field.setAlignment(TextAlignment.Left);
    }
  }
  const widget = field.acroField.getWidgets()[0];
  if (!widget) return;
  const rect = widget.getRectangle();
  if (rect.x >= SIGNATURE_TABLE_RIGHT_EDGE) {
    widget.setRectangle({
      x: PHONE_CELL_VALUE_X,
      y: rect.y - PHONE_CELL_VALUE_SHIFT_DOWN,
      width: PHONE_CELL_VALUE_WIDTH,
      height: PHONE_CELL_VALUE_HEIGHT,
    });
  }
  const cellWidth = widget.getRectangle().width - PHONE_CELL_PADDING;
  if (cellWidth <= 0 || text.length === 0) return;
  const widthAtOnePoint = font.widthOfTextAtSize(text, 1);
  const fitted = Math.floor((cellWidth / widthAtOnePoint) * 10) / 10;
  field.setFontSize(Math.max(PHONE_MIN_FONT_SIZE, Math.min(PHONE_MAX_FONT_SIZE, fitted)));
}

/** Distancia (pt) del borde superior a la linea base de los sellos del encabezado; evita el membrete de la plantilla. */
const HEADER_STAMP_OFFSET = 10;

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Días del alquiler: los estimados de la consulta de origen; sin consulta, se calculan entre inicio y fin (mínimo 1). */
function resolveDurationDays(estimatedDays: number | null | undefined, startAt: Date, endAt: Date): number {
  if (typeof estimatedDays === 'number' && estimatedDays > 0) return estimatedDays;
  const diffMs = endAt.getTime() - startAt.getTime();
  return Math.max(1, Math.ceil(diffMs / 86_400_000));
}

/** Partes de una fecha en hora de Lima (día, mes en palabras, año y dd/mm/aaaa). Sirve para la firma y para la fecha de inicio. */
function signingDateParts(now: Date): { day: string; month: string; year: string; full: string } {
  const [dd, mm, yyyy] = formatLimaDMY(now).split('/');
  return { day: String(Number(dd)), month: MONTHS_ES[Number(mm) - 1] ?? mm, year: yyyy, full: `${dd}/${mm}/${yyyy}` };
}

/**
 * Reunión 21-dic-2026 (urgente): genera el PDF imprimible del CONTRATO DE RESERVA con los datos de la reserva ya llenos
 * (`GET /reservations/{id}/contract/document`). Mismo patrón que el contrato de alquiler (`GetRentalContractDocumentHandler`):
 *
 * - Plantilla activa `RESERVATION_CONTRACT` de la empresa (PDF). Sin plantilla -> 404 `NO_ACTIVE_RESERVATION_CONTRACT_TEMPLATE`.
 * - Plantilla DOCX -> 415 `CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED`.
 * - Si el PDF tiene campos AcroForm de texto, los rellena y aplana; además estampa SIEMPRE un bloque «Datos de la reserva»
 *   al pie de la primera página, para que el documento salga con los datos aunque la plantilla no tenga campos.
 * - Solo lectura: no consume correlativos ni cambia el estado de la reserva. Permiso `RESERVATION.READ_DETAIL`.
 */
@Injectable()
export class GetReservationContractDocumentHandler {
  private readonly logger = new Logger(GetReservationContractDocumentHandler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly templates: TemplateRepositoryPort,
    private readonly templateStorage: TemplateStoragePort,
  ) {}

  async execute(query: GetReservationQuery): Promise<ReservationContractDocumentResult> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });
    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RESERVATION', 'READ_DETAIL', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const reservation = await this.prisma.reservation.findFirst({
      where: {
        id: query.id,
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
        branchId: context.branchId,
      },
      include: { customer: true, vehicle: true, branch: true, inquiry: { select: { estimatedDays: true } } },
    });
    if (!reservation) {
      throw new NotFoundException('Reserva no encontrada.');
    }

    const template = await this.templates.findActive(context.companyId, RESERVATION_CONTRACT_TEMPLATE_TYPE, context.organizationId);
    if (!template || !template.documentUrl) {
      throw new NotFoundException({
        code: 'NO_ACTIVE_RESERVATION_CONTRACT_TEMPLATE',
        detail: 'No existe una plantilla activa de contrato de reserva para esta empresa.',
      });
    }
    const format = template.documentFormat?.toUpperCase();
    if (format === 'DOCX' || /\.docx(\?.*)?$/i.test(template.documentUrl)) {
      throw new UnsupportedMediaTypeException({
        code: 'CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED',
        detail: 'La plantilla del contrato de reserva está en DOCX. Sube una plantilla en formato PDF para generar el documento imprimible.',
      });
    }

    let templateBytes: Buffer;
    try {
      templateBytes = await this.templateStorage.downloadObject(template.documentUrl);
    } catch (err) {
      this.logger.warn(
        JSON.stringify({
          event: 'reservation_contract_template_download_failed',
          reservationId: reservation.id,
          templateId: template.id,
          errorMessage: err instanceof Error ? err.message : String(err),
        }),
      );
      throw new BadGatewayException({
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
        detail: 'No se pudo obtener la plantilla del contrato de reserva. Intenta nuevamente en unos segundos.',
        retryable: true,
      });
    }

    let pdfDoc: PDFDocument;
    try {
      pdfDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });
    } catch {
      throw new BadGatewayException({
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
        detail: 'La plantilla de contrato de reserva recuperada no es un PDF válido.',
        retryable: false,
      });
    }

    const reservationCode = `RES-${reservation.id.slice(0, 8).toUpperCase()}`;
    const printDate = formatLimaDateTime(new Date());
    // Monto variable: sale del dato de la reserva (política vigente), nunca de un valor fijo.
    const amount = `${Number(reservation.requiredPaymentAmount).toFixed(2)} ${reservation.currency}`;
    const startTime = formatLimaDateTime(reservation.startAt).split(' ')[1] ?? '';
    const durationDays = String(resolveDurationDays(reservation.inquiry?.estimatedDays, reservation.startAt, reservation.endAt));
    const signing = signingDateParts(new Date());
    const startParts = signingDateParts(reservation.startAt);
    const values: Record<string, string> = {
      reservationcode: reservationCode,
      codigoreserva: reservationCode,
      numeroreserva: reservationCode,
      printdate: printDate,
      fechaimpresion: printDate,
      customername: reservation.customer?.fullName ?? '',
      cliente: reservation.customer?.fullName ?? '',
      nombrecliente: reservation.customer?.fullName ?? '',
      customerdocument: reservation.customer?.documentNumber ?? '',
      dni: reservation.customer?.documentNumber ?? '',
      documentocliente: reservation.customer?.documentNumber ?? '',
      customeraddress: reservation.customer?.address ?? '',
      direccion: reservation.customer?.address ?? '',
      customerphone: reservation.customer?.phone ?? '',
      telefono: reservation.customer?.phone ?? '',
      telefono1: reservation.customer?.phone ?? '',
      diainicio: startParts.day,
      mesinicio: startParts.month,
      anioinicio: startParts.year.slice(-2),
      dnicontratante: reservation.customer?.documentNumber ?? '',
      diafirmapropietario: signing.day,
      mesfirmapropietario: signing.month,
      diafirmacontratante: signing.day,
      mesfirmacontratante: signing.month,
      starttime: startTime,
      hora: startTime,
      horareserva: startTime,
      horainicio: startTime,
      durationdays: durationDays,
      dias: durationDays,
      diasalquiler: durationDays,
      duraciondias: durationDays,
      signday: signing.day,
      diafirma: signing.day,
      signmonth: signing.month,
      mesfirma: signing.month,
      signyear: signing.year,
      aniofirma: signing.year,
      fechafirma: signing.full,
      vehicleplate: reservation.vehicle?.plate ?? '',
      placa: reservation.vehicle?.plate ?? '',
      vehiclebrand: reservation.vehicle?.brand ?? '',
      marca: reservation.vehicle?.brand ?? '',
      vehiclemodel: reservation.vehicle?.model ?? '',
      modelo: reservation.vehicle?.model ?? '',
      branchname: reservation.branch?.name ?? '',
      sede: reservation.branch?.name ?? '',
      startat: formatLimaDMY(reservation.startAt),
      fechainicio: formatLimaDMY(reservation.startAt),
      endat: formatLimaDMY(reservation.endAt),
      fechafin: formatLimaDMY(reservation.endAt),
      reservationamount: amount,
      montoreserva: amount,
      monto: amount,
    };

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const acroFormFieldsFilled: string[] = [];
    try {
      const form = pdfDoc.getForm();
      const fields = form.getFields();
      const textFieldsByKey = new Map<string, PDFTextField>();
      for (const field of fields) {
        if (field instanceof PDFTextField) textFieldsByKey.set(normalizeAcroFieldName(field.getName()), field);
      }
      const phoneReference = PHONE_ALIGNMENT_REFERENCE_KEYS.map((key) => textFieldsByKey.get(key)).find((f) => f !== undefined);
      for (const field of fields) {
        const normalized = normalizeAcroFieldName(field.getName());
        if (normalized in values && field instanceof PDFTextField) {
          const safeText = pdfSafe(values[normalized]);
          if (PHONE_FIELD_KEYS.has(normalized)) {
            fitPhoneFieldToCell(field, safeText, fontRegular, phoneReference === field ? undefined : phoneReference);
          }
          field.setText(safeText);
          acroFormFieldsFilled.push(field.getName());
        }
      }
      if (acroFormFieldsFilled.length > 0) {
        form.flatten();
      }
    } catch {
      // Plantilla sin AcroForm válido: se continúa con el bloque de datos estampado.
    }

    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();
    const totalPages = pages.length;
    const dataLines = [
      `Cliente: ${values.customername} | Doc.: ${values.customerdocument}`,
      `Vehiculo: ${values.vehiclebrand} ${values.vehiclemodel} | Placa: ${values.vehicleplate}`,
      `Periodo: ${values.startat} ${startTime} al ${values.endat} | Duracion: ${durationDays} dia(s) | Sede: ${values.branchname}`,
      `Monto de reserva: ${amount}`,
    ].map(pdfSafe);

    for (let i = 0; i < totalPages; i++) {
      const page = pages[i];
      const { width, height } = page.getSize();
      // Franja libre del borde superior: el membrete de la plantilla (logo y direccion) empieza unos 18 pt mas abajo.
      page.drawText(`Reserva: ${reservationCode}`, { x: 36, y: height - HEADER_STAMP_OFFSET, size: 8, font: fontBold, color: rgb(0.15, 0.15, 0.15) });
      const dateLabel = `Fecha impresion: ${printDate}`;
      const dateWidth = fontRegular.widthOfTextAtSize(dateLabel, 7);
      page.drawText(dateLabel, { x: Math.max(36, width - dateWidth - 36), y: height - HEADER_STAMP_OFFSET, size: 7, font: fontRegular, color: rgb(0.3, 0.3, 0.3) });
      if (i === 0) {
        page.drawText('Datos de la reserva', { x: 36, y: 62, size: 8, font: fontBold, color: rgb(0.2, 0.2, 0.2) });
        dataLines.forEach((line, idx) => {
          page.drawText(line, { x: 36, y: 50 - idx * 10, size: 7.5, font: fontRegular, color: rgb(0.2, 0.2, 0.2) });
        });
      }
      const pageLabel = `Página ${i + 1} de ${totalPages}`;
      const labelWidth = fontRegular.widthOfTextAtSize(pageLabel, 8.5);
      page.drawText(pageLabel, { x: Math.max(36, (width - labelWidth) / 2), y: 14, size: 8.5, font: fontRegular, color: rgb(0.25, 0.25, 0.25) });
    }

    const bytes = await pdfDoc.save();
    return {
      buffer: Buffer.from(bytes),
      filename: `contrato-reserva-${reservationCode}.pdf`,
      pageCount: totalPages,
      acroFormFieldsFilled,
    };
  }
}
