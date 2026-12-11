import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { PDFDocument, PDFTextField, StandardFonts, degrees, rgb } from 'pdf-lib';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { formatLimaDMY, formatLimaDateTime } from '../../../../common/time/lima-time';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { TemplateStoragePort } from '../../../templates/application/ports/template-storage.port';
import { ContractTemplateResolver } from '../services/contract-template-resolver';
import {
  ContractVariant,
  holderTypeFromContractVariant,
  holderTypeFromDocumentType,
  isCompanyDriverVariantCode,
} from '../../domain/contract-variant';
import { formatRentalCode } from '../../domain/rental-code.helper';
import { computeRentalCosts } from '../../domain/rental-file-rules';
import { resolveBillingWindow } from '../../domain/billing-window';
import { computeCompanyDriverCharge } from '../../domain/company-driver-charge';
import { buildRentalChargeBreakdown } from '../../domain/rental-charge-breakdown';
import { GetRentalContractDocumentQuery } from './get-rental-contract-document.query';

export interface RentalContractDocumentResult {
  buffer: Buffer;
  filename: string;
  pageCount: number;
  isDraft: boolean;
  isReprint: boolean;
  correlativeNumber: string | null;
  acroFormFieldsFilled: string[];
}

function normalizeAcroFieldName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
}

function buildAcroFormValues(params: {
  correlativeNumber: string;
  printDateLima: string;
  customerName: string;
  customerDocument: string;
  customerAddress: string;
  customerPhone: string;
  vehiclePlate: string;
  vehicleBrand: string;
  vehicleModel: string;
  branchName: string;
  startAtLima: string;
  expectedEndAtLima: string;
  depositAmount: string;
  chargeBreakdownSummary?: string;
  companyDriverServiceTotal?: string;
  totalChargedAmount?: string;
}): Record<string, string> {
  return {
    contractnumber: params.correlativeNumber,
    correlativo: params.correlativeNumber,
    numerocontrato: params.correlativeNumber,
    printdate: params.printDateLima,
    fechaimpresion: params.printDateLima,
    customername: params.customerName,
    cliente: params.customerName,
    nombrecliente: params.customerName,
    customerdocument: params.customerDocument,
    dni: params.customerDocument,
    documentocliente: params.customerDocument,
    customeraddress: params.customerAddress,
    direccion: params.customerAddress,
    customerphone: params.customerPhone,
    telefono: params.customerPhone,
    vehicleplate: params.vehiclePlate,
    placa: params.vehiclePlate,
    vehiclebrand: params.vehicleBrand,
    marca: params.vehicleBrand,
    vehiclemodel: params.vehicleModel,
    modelo: params.vehicleModel,
    branchname: params.branchName,
    sede: params.branchName,
    startat: params.startAtLima,
    fechainicio: params.startAtLima,
    expectedendat: params.expectedEndAtLima,
    fechafin: params.expectedEndAtLima,
    depositamount: params.depositAmount,
    garantia: params.depositAmount,
    ...(params.chargeBreakdownSummary ? { chargebreakdown: params.chargeBreakdownSummary, desglose: params.chargeBreakdownSummary } : {}),
    ...(params.companyDriverServiceTotal ? { servicioconductor: params.companyDriverServiceTotal } : {}),
    ...(params.totalChargedAmount ? { totalcobrado: params.totalChargedAmount } : {}),
  };
}

interface TimedCacheEntry<T> {
  value: T;
  expiresAtMs: number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_PDF_CACHE_ENTRIES = 50;
const MAX_TEMPLATE_CACHE_ENTRIES = 20;
const DEFAULT_DOWNLOAD_RETRY_DELAYS_MS: readonly number[] = [150, 400];

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCached<T>(map: Map<string, TimedCacheEntry<T>>, key: string, nowMs: number): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAtMs <= nowMs) {
    map.delete(key);
    return null;
  }
  // Renueva orden LRU
  map.delete(key);
  map.set(key, entry);
  return entry.value;
}

function setCached<T>(map: Map<string, TimedCacheEntry<T>>, key: string, value: T, nowMs: number, ttlMs: number, maxEntries: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(key, { value, expiresAtMs: nowMs + ttlMs });
}

/**
 * API-1 / T2a (2-dic-2026) — Genera el PDF imprimible del contrato (`GET /rentals/{id}/contract/document`).
 * A7 (3-dic-2026): agrega reintento acotado ante fallos transitorios de GCS, caché en memoria por contrato+versión
 * y plantilla, y logs estructurados (tiempos, intentos, memoria) para diagnosticar intermitencias en Cloud Run.
 *
 * - Mismos permisos que `POST /rentals/{id}/contract/print` (`RENTAL.READ` + contexto empresa/sede).
 * - Resuelve la plantilla activa por empresa y variante (`ContractTemplateResolver`).
 * - Plantilla DOCX -> 415 `CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED`.
 * - Contrato anulado (`VOIDED`) -> 409 `CONTRACT_VOIDED`.
 * - Sin plantilla activa -> 404 `NO_ACTIVE_CONTRACT_TEMPLATE`.
 * - Fallo de descarga GCS -> 502 `CONTRACT_TEMPLATE_STORAGE_ERROR` (`retryable: true`) sin exponer el bucket.
 * - Si el PDF contiene campos AcroForm, los rellena con datos reales del alquiler; si no, NO inventa coordenadas.
 * - Estampa correlativo, fecha de impresión (America/Lima), "Página X de Y", marca de agua "BORRADOR"
 *   cuando no está formalizado, y leyenda "REIMPRESIÓN" cuando `contractPrintCount > 0`.
 * - No incrementa `printCount` (solo `POST /rentals/{id}/contract/print` incrementa el contador).
 */
@Injectable()
export class GetRentalContractDocumentHandler {
  private readonly logger = new Logger(GetRentalContractDocumentHandler.name);
  private readonly pdfCache = new Map<string, TimedCacheEntry<RentalContractDocumentResult>>();
  private readonly templateCache = new Map<string, TimedCacheEntry<Buffer>>();
  private readonly retryDelaysMs: readonly number[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly templateResolver: ContractTemplateResolver,
    private readonly templateStorage: TemplateStoragePort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly clock: ClockPort,
    @Optional() retryDelaysMs?: readonly number[],
  ) {
    this.retryDelaysMs = retryDelaysMs ?? DEFAULT_DOWNLOAD_RETRY_DELAYS_MS;
  }

  private async downloadTemplateWithRetry(params: {
    templateId: string;
    templateVersion: number | null;
    templateUrl: string;
    rentalId: string;
    nowMs: number;
  }): Promise<{ bytes: Buffer; attempts: number; templateCacheHit: boolean; downloadMs: number }> {
    const tplKey = `${params.templateId}:${params.templateVersion ?? 0}:${params.templateUrl}`;
    const cachedTemplate = getCached(this.templateCache, tplKey, params.nowMs);
    if (cachedTemplate) {
      return { bytes: cachedTemplate, attempts: 0, templateCacheHit: true, downloadMs: 0 };
    }

    const totalAttempts = 1 + this.retryDelaysMs.length;
    const downloadStart = Date.now();
    let lastError: unknown;

    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
      try {
        const bytes = await this.templateStorage.downloadObject(params.templateUrl);
        setCached(this.templateCache, tplKey, bytes, params.nowMs, DEFAULT_CACHE_TTL_MS, MAX_TEMPLATE_CACHE_ENTRIES);
        return {
          bytes,
          attempts: attempt,
          templateCacheHit: false,
          downloadMs: Date.now() - downloadStart,
        };
      } catch (err) {
        lastError = err;
        this.logger.warn(
          JSON.stringify({
            event: 'contract_document_template_download_attempt_failed',
            rentalId: params.rentalId,
            templateId: params.templateId,
            templateVersion: params.templateVersion,
            attempt,
            totalAttempts,
            errorName: err instanceof Error ? err.name : typeof err,
            errorMessage: err instanceof Error ? err.message : String(err),
          }),
        );
        if (attempt < totalAttempts) {
          await delayMs(this.retryDelaysMs[attempt - 1] ?? 0);
        }
      }
    }

    if (lastError instanceof BadGatewayException) {
      const response = lastError.getResponse();
      if (response && typeof response === 'object') {
        throw new BadGatewayException({
          ...(response as Record<string, unknown>),
          retryable: true,
        });
      }
    }
    throw new BadGatewayException({
      code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
      detail: 'No se pudo obtener la plantilla del contrato desde el almacenamiento. Intenta nuevamente en unos segundos.',
      retryable: true,
    });
  }

  async execute(query: GetRentalContractDocumentQuery): Promise<RentalContractDocumentResult> {
    const requestStartedAt = Date.now();
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'READ', {
      companyId: context.companyId,
      branchId: context.branchId,
    });

    const rental = await this.prisma.rental.findFirst({
      where: {
        id: query.rentalId,
        organizationId: context.organizationId,
        operatingCompanyId: context.companyId,
        branchId: context.branchId,
      },
      include: {
        contract: true,
        customer: true,
        vehicle: true,
        branch: true,
        deposit: true,
        chargeLines: true,
        reservation: true,
        inquiry: { include: { quotations: { orderBy: { createdAt: 'desc' }, take: 1 } } },
      },
    });

    if (!rental) {
      throw new NotFoundException({
        code: 'RENTAL_NOT_FOUND',
        detail: 'Alquiler no encontrado.',
      });
    }

    if (rental.contract?.isVoided) {
      throw new ConflictException({
        code: 'CONTRACT_VOIDED',
        detail: 'No se puede generar el documento porque el contrato fue anulado.',
      });
    }

    const holderType =
      holderTypeFromContractVariant(rental.contract?.contractVariant) ??
      holderTypeFromDocumentType(rental.customer?.documentType);
    const variant: ContractVariant | undefined = holderType
      ? {
          holderType,
          withCompanyDriver: isCompanyDriverVariantCode(rental.contract?.contractVariant),
        }
      : undefined;

    const resolved = await this.templateResolver.resolve(context.companyId, context.organizationId, variant);
    if (!resolved.template || !resolved.template.documentUrl) {
      throw new NotFoundException({
        code: 'NO_ACTIVE_CONTRACT_TEMPLATE',
        detail: 'No existe una plantilla activa de contrato para esta empresa.',
      });
    }

    const templateUrl = resolved.template.documentUrl;
    const format = resolved.template.documentFormat?.toUpperCase();
    const isDocx = format === 'DOCX' || /\.docx(\?.*)?$/i.test(templateUrl);
    if (isDocx) {
      throw new UnsupportedMediaTypeException({
        code: 'CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED',
        detail:
          'La plantilla activa del contrato está en formato DOCX, que aún no soporta estampado PDF automático. Sube una plantilla en formato PDF para generar el documento imprimible.',
      });
    }

    const now = this.clock.now();
    const nowMs = now.getTime();
    const printDateLima = formatLimaDateTime(now);
    const isFormalized = rental.contract?.status === 'SIGNED';
    const isDraft = !isFormalized;
    const isReprint = isFormalized && (rental.contract?.printCount ?? 0) > 0;
    const correlativeNumber = rental.contract?.correlativeNumber ?? null;
    const displayCorrelative = correlativeNumber ?? (isDraft ? 'BORRADOR' : formatRentalCode(rental.id));

    // H-P1b (10-dic-2026): desglose detallado (alquiler + servicio de conductor - reserva = total) para contrato impreso.
    const rentalAny = rental as typeof rental & {
      chargeLines?: Array<{ concept: string; dailyRate: unknown; days: number; subtotal: unknown }>;
      reservation?: { startAt?: Date | null; endAt?: Date | null; paymentAmount?: unknown; paymentValidatedAt?: Date | null } | null;
      inquiry?: { quotations?: Array<{ estimatedDays?: number | null }> } | null;
      planCode?: string;
      companyDriverDailyRate?: unknown;
      createdAt?: Date;
    };
    const billingWindow = resolveBillingWindow({
      startAt: rental.startAt,
      expectedEndAt: rental.expectedEndAt,
      reservationStartAt: rentalAny.reservation?.startAt ?? null,
      reservationEndAt: rentalAny.reservation?.endAt ?? null,
      estimatedDays: rentalAny.inquiry?.quotations?.[0]?.estimatedDays ?? null,
      fallbackStartAt: rentalAny.createdAt ?? now,
    });
    const costs = rental.vehicle
      ? computeRentalCosts({
          planCode: rentalAny.planCode ?? 'NORMAL',
          vehicle: {
            dailyRate: (rental.vehicle as any).dailyRate ?? null,
            rateNormal: (rental.vehicle as any).rateNormal ?? null,
            ratePlus: (rental.vehicle as any).ratePlus ?? null,
            rateLibre: (rental.vehicle as any).rateLibre ?? null,
          },
          startAt: billingWindow.startAt,
          expectedEndAt: billingWindow.expectedEndAt,
          airportServiceAmount: null,
          lateFee: null,
          fuelPenalty: null,
        })
      : null;
    const persistedDriverLine = (rentalAny.chargeLines ?? []).find((l) => l.concept === 'SERVICIO_CONDUCTOR') ?? null;
    const isCompanyDriver =
      isCompanyDriverVariantCode(rental.contract?.contractVariant) ||
      rental.contract?.depositRequired === false;
    const computedDriver = isCompanyDriver
      ? computeCompanyDriverCharge({
          dailyRate: process.env.COMPANY_DRIVER_DAILY_RATE,
          currency: process.env.COMPANY_DRIVER_DAILY_RATE_CURRENCY,
          manualDailyRate:
            rentalAny.companyDriverDailyRate != null ? Number(rentalAny.companyDriverDailyRate).toFixed(2) : null,
          startAt: billingWindow.startAt,
          expectedEndAt: billingWindow.expectedEndAt,
        })
      : null;
    const driverForBreakdown = persistedDriverLine
      ? {
          dailyRate: Number(persistedDriverLine.dailyRate),
          days: persistedDriverLine.days,
          subtotal: Number(persistedDriverLine.subtotal),
        }
      : computedDriver?.configured
        ? {
            dailyRate: Number(computedDriver.dailyRate),
            days: computedDriver.days,
            subtotal: Number(computedDriver.total),
          }
        : null;
    const resCreditForRent =
      isCompanyDriver && rentalAny.reservation?.paymentValidatedAt && rentalAny.reservation.paymentAmount != null
        ? Math.min(
            Number(rentalAny.reservation.paymentAmount),
            (costs?.rentalTotal ?? 0) + (driverForBreakdown?.subtotal ?? 0),
          )
        : 0;
    const chargeBreakdown =
      costs && (costs.rentalTotal > 0 || (driverForBreakdown?.subtotal ?? 0) > 0)
        ? buildRentalChargeBreakdown({
            currency: 'PEN',
            rentalDailyRate: costs.dailyRate,
            days: costs.daysCount,
            rentalSubtotal: costs.rentalTotal,
            companyDriver: driverForBreakdown,
            reservationCreditApplied: resCreditForRent,
          })
        : null;
    // pdf-lib StandardFonts (WinAnsi) no admite '−' (U+2212) ni '×' fuera de WinAnsi: normalizamos '-' y 'x' al dibujar en PDF.
    const pdfSafeBreakdownText = chargeBreakdown
      ? chargeBreakdown.summaryText.replace(/\u2212/g, '-').replace(/\u00b7/g, '|')
      : null;

    const pdfCacheKey = [
      rental.id,
      rental.version ?? 0,
      rental.contract?.id ?? 'draft',
      rental.contract?.status ?? 'NONE',
      correlativeNumber ?? 'NONE',
      rental.contract?.printCount ?? 0,
      resolved.template.id,
      resolved.template.version,
      printDateLima,
      rental.customer?.fullName ?? '',
      rental.vehicle?.plate ?? '',
      pdfSafeBreakdownText ?? '',
    ].join(':');

    const cachedPdf = getCached(this.pdfCache, pdfCacheKey, nowMs);
    if (cachedPdf) {
      await this.auditRepository.recordRentalEvent({
        organizationId: context.organizationId,
        actorUserId: query.firebaseUid,
        rentalId: rental.id,
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        changes: {
          templateId: resolved.template.id,
          templateVersion: resolved.template.version,
          correlativeNumber,
          isDraft,
          isReprint,
          pageCount: cachedPdf.pageCount,
          acroFormFieldsFilledCount: cachedPdf.acroFormFieldsFilled.length,
          cacheHit: true,
        },
      });
      this.logger.log(
        JSON.stringify({
          event: 'contract_document_generated',
          rentalId: rental.id,
          templateId: resolved.template.id,
          templateVersion: resolved.template.version,
          cacheHit: true,
          templateCacheHit: true,
          downloadAttempts: 0,
          totalMs: Date.now() - requestStartedAt,
          pageCount: cachedPdf.pageCount,
          pdfBytes: cachedPdf.buffer.length,
        }),
      );
      return {
        ...cachedPdf,
        buffer: Buffer.from(cachedPdf.buffer),
      };
    }

    const { bytes: templateBytes, attempts: downloadAttempts, templateCacheHit, downloadMs } =
      await this.downloadTemplateWithRetry({
        templateId: resolved.template.id,
        templateVersion: resolved.template.version,
        templateUrl,
        rentalId: rental.id,
        nowMs,
      });

    const renderStartedAt = Date.now();
    let pdfDoc: PDFDocument;
    try {
      pdfDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });
    } catch (err) {
      this.logger.error(
        JSON.stringify({
          event: 'contract_document_pdf_load_failed',
          rentalId: rental.id,
          templateId: resolved.template.id,
          templateVersion: resolved.template.version,
          templateBytes: templateBytes.length,
          errorMessage: err instanceof Error ? err.message : String(err),
        }),
      );
      throw new BadGatewayException({
        code: 'CONTRACT_TEMPLATE_STORAGE_ERROR',
        detail: 'La plantilla de contrato recuperada no es un archivo PDF válido.',
        retryable: false,
      });
    }

    // Rellenar campos AcroForm si la plantilla los define (nunca inventar coordenadas para campos inexistentes)
    const acroFormFieldsFilled: string[] = [];
    try {
      const form = pdfDoc.getForm();
      const fields = form.getFields();
      if (fields.length > 0) {
        const values = buildAcroFormValues({
          correlativeNumber: displayCorrelative,
          printDateLima,
          customerName: rental.customer?.fullName ?? '',
          customerDocument: rental.customer?.documentNumber ?? '',
          customerAddress: rental.customer?.address ?? '',
          customerPhone: rental.customer?.phone ?? '',
          vehiclePlate: rental.vehicle?.plate ?? '',
          vehicleBrand: rental.vehicle?.brand ?? '',
          vehicleModel: rental.vehicle?.model ?? '',
          branchName: rental.branch?.name ?? '',
          startAtLima: rental.startAt ? formatLimaDMY(rental.startAt) : '',
          expectedEndAtLima: rental.expectedEndAt ? formatLimaDMY(rental.expectedEndAt) : '',
          depositAmount: rental.deposit ? `${Number(rental.deposit.originalAmount).toFixed(2)} ${rental.deposit.currency}` : '0.00',
          chargeBreakdownSummary: pdfSafeBreakdownText ?? undefined,
          companyDriverServiceTotal: driverForBreakdown ? `S/ ${driverForBreakdown.subtotal.toFixed(2)}` : undefined,
          totalChargedAmount: chargeBreakdown ? `S/ ${chargeBreakdown.totalExpected.toFixed(2)}` : undefined,
        });

        for (const field of fields) {
          const rawName = field.getName();
          const normalized = normalizeAcroFieldName(rawName);
          if (normalized in values && field instanceof PDFTextField) {
            field.setText(values[normalized]);
            acroFormFieldsFilled.push(rawName);
          }
        }
        if (acroFormFieldsFilled.length > 0) {
          form.flatten();
        }
      }
    } catch {
      // Plantilla sin AcroForm válido: se continúa estampando solo encabezado, paginación y marcas.
    }

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();
    const totalPages = pages.length;

    for (let i = 0; i < totalPages; i++) {
      const page = pages[i];
      const { width, height } = page.getSize();

      // Encabezado superior: correlativo y fecha de impresión
      page.drawText(`Correlativo: ${displayCorrelative}`, {
        x: 36,
        y: height - 24,
        size: 9,
        font: fontBold,
        color: rgb(0.15, 0.15, 0.15),
      });

      const dateLabel = `Fecha impresión: ${printDateLima}`;
      const dateWidth = fontRegular.widthOfTextAtSize(dateLabel, 8);
      page.drawText(dateLabel, {
        x: Math.max(36, width - dateWidth - 36),
        y: height - 24,
        size: 8,
        font: fontRegular,
        color: rgb(0.3, 0.3, 0.3),
      });

      // Marca de agua BORRADOR si no está formalizado
      if (isDraft) {
        const watermark = 'BORRADOR';
        const wmSize = 54;
        const wmWidth = fontBold.widthOfTextAtSize(watermark, wmSize);
        page.drawText(watermark, {
          x: Math.max(40, (width - wmWidth * 0.7) / 2),
          y: height / 2 - 40,
          size: wmSize,
          font: fontBold,
          color: rgb(0.75, 0.15, 0.15),
          opacity: 0.22,
          rotate: degrees(45),
        });
      }

      // Leyenda REIMPRESIÓN cuando printCount > 0 (en contrato formalizado)
      if (isReprint) {
        const reprintLabel = 'REIMPRESIÓN';
        const rw = fontBold.widthOfTextAtSize(reprintLabel, 10);
        page.drawText(reprintLabel, {
          x: Math.max(36, (width - rw) / 2),
          y: height - 24,
          size: 10,
          font: fontBold,
          color: rgb(0.7, 0.15, 0.15),
        });
      }

      // H-P1b (10-dic-2026): estampa el desglose detallado en la primera página del contrato impreso.
      if (i === 0 && pdfSafeBreakdownText) {
        page.drawText(`Detalle de cobro: ${pdfSafeBreakdownText}`, {
          x: 36,
          y: 32,
          size: 7.5,
          font: fontRegular,
          color: rgb(0.2, 0.2, 0.2),
        });
      }

      // Pie de página: Página X de Y
      const pageLabel = `Página ${i + 1} de ${totalPages}`;
      const pageLabelWidth = fontRegular.widthOfTextAtSize(pageLabel, 8.5);
      page.drawText(pageLabel, {
        x: Math.max(36, (width - pageLabelWidth) / 2),
        y: 18,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.25, 0.25, 0.25),
      });
    }

    const pdfBytes = await pdfDoc.save();
    const safeRef = (correlativeNumber ?? formatRentalCode(rental.id)).replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `contrato-${safeRef}.pdf`;

    const result: RentalContractDocumentResult = {
      buffer: Buffer.from(pdfBytes),
      filename,
      pageCount: totalPages,
      isDraft,
      isReprint,
      correlativeNumber,
      acroFormFieldsFilled,
    };

    setCached(this.pdfCache, pdfCacheKey, result, nowMs, DEFAULT_CACHE_TTL_MS, MAX_PDF_CACHE_ENTRIES);

    await this.auditRepository.recordRentalEvent({
      organizationId: context.organizationId,
      actorUserId: query.firebaseUid,
      rentalId: rental.id,
      action: 'CONTRACT_DOCUMENT_DOWNLOADED',
      changes: {
        templateId: resolved.template.id,
        templateVersion: resolved.template.version,
        correlativeNumber,
        isDraft,
        isReprint,
        pageCount: totalPages,
        acroFormFieldsFilledCount: acroFormFieldsFilled.length,
        cacheHit: false,
      },
    });

    this.logger.log(
      JSON.stringify({
        event: 'contract_document_generated',
        rentalId: rental.id,
        templateId: resolved.template.id,
        templateVersion: resolved.template.version,
        cacheHit: false,
        templateCacheHit,
        downloadAttempts,
        downloadMs,
        renderMs: Date.now() - renderStartedAt,
        totalMs: Date.now() - requestStartedAt,
        pageCount: totalPages,
        pdfBytes: result.buffer.length,
        rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      }),
    );

    return {
      ...result,
      buffer: Buffer.from(result.buffer),
    };
  }
}
