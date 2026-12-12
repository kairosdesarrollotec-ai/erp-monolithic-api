import { PrismaRentalNotaryContractPersistence } from '../../infrastructure/persistence/prisma-rental-notary-contract.persistence';
import { FormalizeContractHandler } from './formalize-contract.handler';
import { FormalizeContractCommand } from './formalize-contract.command';
import { AuthorizeExtensionHandler } from './authorize-extension.handler';
import { AuthorizeExtensionCommand } from './authorize-extension.command';
import { ValidateDocumentsHandler } from './validate-documents.handler';
import { ValidateDocumentsCommand } from './validate-documents.command';
import { RequestEvidenceUploadSessionHandler } from './request-evidence-upload-session.handler';
import { RequestEvidenceUploadSessionCommand } from './request-evidence-upload-session.command';
import { RecordEvidenceHandler } from './record-evidence.handler';
import { RecordEvidenceCommand } from './record-evidence.command';
import {
  DeliveryEvidenceNotAllowedInStage3Error,
  FormalizeRequiresNotaryEvaluationError,
  InvalidRentAmountError,
  RentalDocumentsIncompleteError,
} from '../../domain/rental-errors';
import { requiredDocumentsFor as rentalRequiredDocs } from '../../domain/required-documents';
import { requiredDocumentsFor as inquiryRequiredDocs } from '../../../inquiries/domain/inquiry-nationality';
import { evidenceZoneLabel } from '../../../../common/domain/checklist-evidence';
import { CloseFinancialHandler } from '../../../returns/application/commands/close-financial.handler';
import { CloseFinancialCommand } from '../../../returns/application/commands/close-financial.command';
import { CloseReturnHandler } from '../../../returns/application/commands/close-return.handler';
import { CloseReturnCommand } from '../../../returns/application/commands/close-return.command';
import { CompleteInspectionHandler } from '../../../returns/application/commands/complete-inspection.handler';
import { CompleteInspectionCommand } from '../../../returns/application/commands/complete-inspection.command';
import {
  HolderNotificationRequiredError,
  MissingResponsibilityDocumentError,
} from '../../../returns/domain/return-errors';
import {
  isResponsibilityDocumentRequired,
  resolveGuaranteeResolution,
} from '../../../returns/domain/return-rules';
import { toReturnEvidenceResponse, toReturnResponse } from '../../../returns/presentation/http/return.mapper';
import { toRentalResponse } from '../../presentation/http/rental.mapper';
import { RecordReservationDocumentHandler } from '../../../reservations/application/commands/record-reservation-document.handler';
import { ListPaymentMovementsHandler } from '../../../payments/application/queries/list-payment-movements.handler';
import { ListPaymentMovementsQuery } from '../../../payments/application/queries/list-payment-movements.query';
import { RegisteredByAuditService } from '../../../audit/application/services/registered-by-audit.service';
import { GetRentalHandler } from '../queries/get-rental.handler';
import { GetRentalQuery } from '../queries/get-rental.query';
import { CreateCustomerHandler } from '../../../customers/application/commands/create-customer.handler';
import { CreateCustomerCommand } from '../../../customers/application/commands/create-customer.command';
import { CompleteQuickInquiryHandler } from '../../../inquiries/application/commands/complete-quick-inquiry.handler';
import { CompleteQuickInquiryCommand } from '../../../inquiries/application/commands/complete-quick-inquiry.command';
import { assertReservationWithinGuarantee } from '../../../reservations/domain/reservation-guarantee';
import { ReservationExceedsGuaranteeError } from '../../../reservations/domain/reservation-errors';

describe('Hallazgos re-test 10-dic-2026 (H-P1, H-P1b, H-D2, H-D3, H-X1, H-F1, H-N1b, H-N21, Video 360)', () => {
  const scope = { organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'branch-1' };
  const baseContext = { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1', roleId: 'role-1', roleKey: 'GERENCIA', roleName: 'Gerencia' };

  describe('H-P1: pago de alquiler con conductor de la empresa (sin garantía) es idempotente', () => {
    it('crea 1 rentalPayment y 0 rentalDeposit cuando depositRequired=false; repetir con mismo voucher no duplica', async () => {
      const createdPayments: any[] = [];
      const createdDeposits: any[] = [];
      const chargeLines: any[] = [];

      const txMock: any = {
        rentalContract: { upsert: jest.fn().mockResolvedValue({}) },
        rentalDeposit: { upsert: jest.fn(async (args) => { createdDeposits.push(args); }) },
        rentalChargeLine: { upsert: jest.fn(async (args) => { chargeLines.push(args); }) },
        rentalPayment: {
          findFirst: jest.fn(async ({ where }: any) => {
            const orList = where.OR ?? [];
            return (
              createdPayments.find((p) =>
                orList.some(
                  (c: any) =>
                    (c.voucherDocumentId && p.voucherDocumentId === c.voucherDocumentId) ||
                    (c.operationNumber && p.operationNumber === c.operationNumber),
                ),
              ) ?? null
            );
          }),
          create: jest.fn(async ({ data }: any) => {
            createdPayments.push(data);
            return { id: `pay-${createdPayments.length}`, ...data };
          }),
        },
      };

      const persistence = new PrismaRentalNotaryContractPersistence(txMock);
      const input: any = {
        rentalId: 'rent-1',
        scope,
        expectedVersion: 1,
        documentRef: 'CONTRATO-1',
        depositRequired: false,
        depositAmount: '0.00',
        currency: 'PEN',
        reservationCreditAmount: '0.00',
        reservationCreditExcess: '0.00',
        contractVariant: 'NATURAL_WITH_COMPANY_DRIVER',
        updatedBy: 'uid-1',
        companyDriverServiceLine: {
          concept: 'SERVICIO_CONDUCTOR',
          dailyRate: '80.00',
          days: 2,
          subtotal: '160.00',
          currency: 'PEN',
          registeredBy: 'uid-1',
        },
        rentPayment: {
          amount: '760.00',
          currency: 'PEN',
          method: 'TRANSFERENCIA',
          operationNumber: 'QA-COND-ALQ-1003',
          payerName: 'Cliente QA',
          voucherDocumentId: 'voucher-uuid-1',
          breakdownLines: [
            { concepto: 'ALQUILER', label: 'Alquiler', dailyRate: 300, days: 2, subtotal: 600, currency: 'PEN' },
            { concepto: 'SERVICIO_CONDUCTOR', label: 'Servicio de conductor', dailyRate: 80, days: 2, subtotal: 160, currency: 'PEN' },
          ],
          registeredBy: 'uid-1',
        },
      };

      await persistence.formalizeContractAndDeposit(input, txMock);
      await persistence.formalizeContractAndDeposit(input, txMock);

      expect(createdDeposits).toHaveLength(0);
      expect(createdPayments).toHaveLength(1);
      expect(createdPayments[0]).toMatchObject({
        rentalId: 'rent-1',
        operationNumber: 'QA-COND-ALQ-1003',
        voucherDocumentId: 'voucher-uuid-1',
        status: 'PAID',
      });
      expect(chargeLines.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('H-P1b: servicio de conductor suma al total al formalizar y recalcula en ampliación', () => {
    it('exige 760 (600 alquiler + 160 conductor) cuando se envía companyDriverDailyRate=80 y rechaza 600', async () => {
      const startAt = new Date('2026-12-10T10:00:00Z');
      const expectedEndAt = new Date('2026-12-12T10:00:00Z');
      const rental: any = {
        id: 'rent-driver-1',
        ...scope,
        status: 'CONTRACTING',
        planCode: 'NORMAL',
        vehicleId: 'veh-1',
        vehicleDepositMinimum: 800,
        startAt,
        expectedEndAt,
        createdAt: startAt,
        reservationId: null,
        inquiryId: null,
        payments: [],
        version: 3,
      };
      const formalizeMock = jest.fn(async () => ({ ...rental, status: 'PENDING_DELIVERY', version: 4 }));
      const rentalsRepo: any = {
        findById: jest.fn().mockResolvedValue(rental),
        findVehicleById: jest.fn().mockResolvedValue({ dailyRate: 300, rateNormal: 300, ratePlus: 350, rateLibre: 400 }),
        findRentalDocumentById: jest.fn().mockResolvedValue({ id: 'doc-v1', documentType: 'PAYMENT_VOUCHER' }),
        formalizeContract: formalizeMock,
      };
      const handler = new FormalizeContractHandler(
        rentalsRepo,
        { resolve: jest.fn().mockResolvedValue({ template: { id: 'tpl-1' }, fallbackUsed: false }) } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { run: async (fn: any) => fn({}) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        { publish: jest.fn().mockResolvedValue(undefined) } as any,
      );

      // Con solo S/ 600 (olvidando los S/ 160 del conductor) -> 422 INVALID_RENT_AMOUNT exigiendo 760.00
      await expect(
        handler.execute(
          new FormalizeContractCommand(
            'rent-driver-1',
            'uid-1',
            'comp-1',
            'branch-1',
            3,
            'CONTRATO-1',
            undefined,
            undefined,
            undefined,
            { holderType: 'NATURAL', withCompanyDriver: true },
            undefined,
            true,
            { method: 'TRANSFERENCIA', amount: '600.00', operationNumber: 'OP-1', voucherDocumentId: 'doc-v1' },
            undefined,
            '80.00',
          ),
        ),
      ).rejects.toBeInstanceOf(InvalidRentAmountError);

      // Con S/ 760.00 -> formaliza, guarda línea SERVICIO_CONDUCTOR y breakdownLines en rentPayment
      await handler.execute(
        new FormalizeContractCommand(
          'rent-driver-1',
          'uid-1',
          'comp-1',
          'branch-1',
          3,
          'CONTRATO-1',
          undefined,
          undefined,
          undefined,
          { holderType: 'NATURAL', withCompanyDriver: true },
          undefined,
          true,
          { method: 'TRANSFERENCIA', amount: '760.00', operationNumber: 'OP-1', voucherDocumentId: 'doc-v1' },
          undefined,
          '80.00',
        ),
      );

      expect(formalizeMock).toHaveBeenCalledTimes(1);
      const callArg = formalizeMock.mock.calls[0][0];
      expect(callArg.depositRequired).toBe(false);
      expect(callArg.companyDriverDailyRate).toBe('80.00');
      expect(callArg.companyDriverServiceLine).toEqual({
        concept: 'SERVICIO_CONDUCTOR',
        dailyRate: '80.00',
        days: 2,
        subtotal: '160.00',
        currency: 'PEN',
        registeredBy: 'uid-1',
      });
      expect(callArg.rentPayment.breakdownLines).toHaveLength(2);
    });

    it('al autorizar una ampliación recalcula SERVICIO_CONDUCTOR y registra COMPANY_DRIVER_LINE_RECALCULATED', async () => {
      const startAt = new Date('2026-12-10T10:00:00Z');
      const oldEnd = new Date('2026-12-12T10:00:00Z');
      const newEnd = new Date('2026-12-14T10:00:00Z');
      const rental: any = {
        id: 'rent-ext-1',
        ...scope,
        status: 'EXTENSION_PENDING',
        vehicleId: 'veh-1',
        startAt,
        expectedEndAt: oldEnd,
        companyDriverDailyRate: '80.00',
        contract: { contractVariant: 'NATURAL_WITH_DRIVER', depositRequired: false },
        version: 5,
      };
      const upsertChargeLine = jest.fn().mockResolvedValue({});
      const recordRentalEvent = jest.fn().mockResolvedValue(undefined);
      const rentalsRepo: any = {
        findById: jest.fn().mockResolvedValue(rental),
        findPendingExtensionByRentalId: jest.fn().mockResolvedValue({
          id: 'ext-1',
          requestedAt: oldEnd,
          requestedEndAt: newEnd,
        }),
        findVehicleCommitmentOverlap: jest.fn().mockResolvedValue(false),
        authorizeExtension: jest.fn().mockResolvedValue({ ...rental, status: 'ACTIVE', expectedEndAt: newEnd, version: 6 }),
        upsertChargeLine,
      };
      const handler = new AuthorizeExtensionHandler(
        rentalsRepo,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { run: async (fn: any) => fn({}) } as any,
        { recordRentalEvent } as any,
        { publish: jest.fn().mockResolvedValue(undefined) } as any,
      );

      await handler.execute(new AuthorizeExtensionCommand('rent-ext-1', 'uid-1', 'comp-1', 'branch-1', 5, 'pay-ext', 'ADENDA-1'));

      expect(upsertChargeLine).toHaveBeenCalledWith(
        expect.objectContaining({
          rentalId: 'rent-ext-1',
          concept: 'SERVICIO_CONDUCTOR',
          dailyRate: '80.00',
          days: 4,
          subtotal: '320.00',
        }),
        expect.anything(),
      );
      expect(recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'COMPANY_DRIVER_LINE_RECALCULATED',
          changes: expect.objectContaining({ previousDays: 2, newDays: 4, previousSubtotal: '160.00', newSubtotal: '320.00' }),
        }),
        expect.anything(),
      );
    });
  });

  describe('H-F1: formalizar sin evaluar notaría y subir evidencia en etapa 3', () => {
    it('formalizar en estado NOTARY_EVALUATION devuelve 409 NOTARY_EVALUATION_REQUIRED con mensaje accionable', async () => {
      const handler = new FormalizeContractHandler(
        { findById: jest.fn().mockResolvedValue({ id: 'r1', ...scope, status: 'NOTARY_EVALUATION' }) } as any,
        {} as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        {} as any,
        {} as any,
        {} as any,
      );

      await expect(
        handler.execute(new FormalizeContractCommand('r1', 'uid-1', 'comp-1', 'branch-1', 2, 'REF', '500', 'PEN')),
      ).rejects.toMatchObject({
        code: 'NOTARY_EVALUATION_REQUIRED',
        message: 'Antes de formalizar evalúa la notaría (verificación biométrica favorable).',
      });
      await expect(
        handler.execute(new FormalizeContractCommand('r1', 'uid-1', 'comp-1', 'branch-1', 2, 'REF', '500', 'PEN')),
      ).rejects.toBeInstanceOf(FormalizeRequiresNotaryEvaluationError);
    });

    it('subir o registrar evidencia de entrega (FRONTAL) en etapa 3 indica que corresponde a etapa 4', async () => {
      const rentals = { findById: jest.fn().mockResolvedValue({ id: 'r1', ...scope, status: 'CONTRACTING' }) } as any;
      const uploadHandler = new RequestEvidenceUploadSessionHandler(
        {} as any,
        rentals,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        {} as any,
      );
      await expect(
        uploadHandler.execute(
          new RequestEvidenceUploadSessionCommand('r1', 'uid-1', 'comp-1', 'branch-1', 'PHOTO', 'FRONTAL', 'image/jpeg', 1024),
        ),
      ).rejects.toBeInstanceOf(DeliveryEvidenceNotAllowedInStage3Error);

      const recordHandler = new RecordEvidenceHandler(
        {} as any,
        rentals,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
      );
      await expect(
        recordHandler.execute(
          new RecordEvidenceCommand(
            'r1',
            'uid-1',
            'comp-1',
            'branch-1',
            'PHOTO',
            'FRONTAL',
            'https://storage.googleapis.com/kairos-test/p.jpg',
          ),
        ),
      ).rejects.toMatchObject({
        message: 'La evidencia de entrega se sube en la etapa 4, después de formalizar el contrato.',
      });
    });
  });

  describe('H-X1: fuente única de documentos extranjero y mensaje específico cuando falta fecha de ingreso', () => {
    it('Consulta y Paso 1 devuelven exactamente los mismos requisitos para EXTRANJERO con tipo y CE opcional', () => {
      const fromRental = rentalRequiredDocs('EXTRANJERO');
      const fromInquiry = inquiryRequiredDocs('EXTRANJERO');
      expect(fromInquiry).toEqual(fromRental);
      expect(fromRental.find((d) => d.code === 'PASAPORTE')).toMatchObject({ tipo: 'archivo', requerido: true });
      expect(fromRental.find((d) => d.code === 'LICENCIA_CONDUCIR')).toMatchObject({
        label: 'Licencia de conducir (anverso y reverso)',
        tipo: 'archivo',
        requerido: true,
      });
      expect(fromRental.find((d) => d.code === 'CONSTANCIA_HOSPEDAJE')).toMatchObject({ tipo: 'archivo', requerido: true });
      expect(fromRental.find((d) => d.code === 'FECHA_INGRESO')).toMatchObject({ tipo: 'dato', requerido: true });
      expect(fromRental.find((d) => d.code === 'CARNE_EXTRANJERIA')).toMatchObject({ tipo: 'archivo', requerido: false });
    });

    it('cuando solo falta la fecha de ingreso al país devuelve mensaje específico de ficha (no «Súbelos»)', async () => {
      const handler = new ValidateDocumentsHandler(
        {
          findById: jest.fn().mockResolvedValue({ id: 'r1', ...scope, status: 'DRAFT', customerId: 'cust-1' }),
          findCustomerById: jest.fn().mockResolvedValue({
            id: 'cust-1',
            nationality: 'EXTRANJERO',
            documentType: 'PASAPORTE',
            countryEntryDate: null,
          }),
        } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        {} as any,
        {} as any,
      );

      await expect(
        handler.execute(
          new ValidateDocumentsCommand('r1', 'uid-1', 'comp-1', 'branch-1', 1, {
            passportValid: true,
            driverLicenseValid: true,
            addressOrStayProofValid: true,
          }),
        ),
      ).rejects.toMatchObject({
        code: 'DOCUMENTS_INCOMPLETE',
        message: 'Falta la fecha de ingreso al país en la ficha del cliente.',
      });

      await expect(
        handler.execute(
          new ValidateDocumentsCommand('r1', 'uid-1', 'comp-1', 'branch-1', 1, {
            passportValid: false,
            driverLicenseValid: true,
            addressOrStayProofValid: true,
          }),
        ),
      ).rejects.toBeInstanceOf(RentalDocumentsIncompleteError);
    });
  });

  describe('H-D2 y H-D3: devolución sin garantía con multa aparte y tercero sin notificación al titular', () => {
    it('H-D2: sin garantía, multa de combustible S/ 70 genera cargo aparte y devuelve retenidoDeGarantia=0', async () => {
      const upsertPendingCharges = jest.fn(async (charges: any[]) =>
        charges.map((c, idx) => ({ id: `pc-${idx + 1}`, ...c, status: 'PENDING', createdAt: new Date() })),
      );
      const ret: any = {
        id: 'ret-1',
        ...scope,
        rentalId: 'rent-1',
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        vehiclePlate: 'QAR-201',
        customerName: 'Cliente QA',
        status: 'SIN_DANOS',
        custodyHolder: 'EMPRESA',
        customerPresent: true,
        depositRequired: false,
        fuelPenaltyAmount: 70,
        damages: [],
        immobilizationCharges: [],
        scheduledAt: new Date(),
        receivedAt: new Date(),
        inspectedAt: new Date(),
        closedAt: null,
        closedBy: null,
        finalSettlementAmount: null,
        notes: null,
        createdAt: new Date(),
        createdBy: 'uid-1',
        updatedAt: new Date(),
        updatedBy: 'uid-1',
        version: 2,
      };
      const returnsRepo: any = {
        findById: jest.fn().mockResolvedValue(ret),
        update: jest.fn().mockResolvedValue({ ...ret, status: 'CIERRE_FINANCIERO', finalSettlementAmount: 0, version: 3 }),
        upsertPendingCharges,
      };
      const handler = new CloseFinancialHandler(
        { authorize: jest.fn().mockResolvedValue({ context: baseContext, scope }) } as any,
        returnsRepo,
        { findById: jest.fn().mockResolvedValue({ id: 'rent-1', contract: { depositRequired: false }, deposit: null }) } as any,
        { settleDeposit: jest.fn() } as any,
        { run: async (fn: any) => fn({}) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        { publish: jest.fn().mockResolvedValue(undefined) } as any,
        { findOpenIncidentIds: jest.fn().mockResolvedValue([]) } as any,
      );

      const result = await handler.execute(new CloseFinancialCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 2, 0, 0));
      expect(upsertPendingCharges).toHaveBeenCalledWith(
        [expect.objectContaining({ concept: 'MULTA_COMBUSTIBLE', amount: 70, returnId: 'ret-1', customerId: 'cust-1' })],
        expect.anything(),
      );
      const response = toReturnResponse(result);
      expect(response.retenidoDeGarantia).toBe(0);
      expect(response.cargosAparte).toEqual([
        expect.objectContaining({ concepto: 'MULTA_COMBUSTIBLE', monto: 70, estado: 'PENDING' }),
      ]);
    });

    it('H-D3: devolución por tercero sin notificación al titular no bloquea por defecto (notificacionTitularPendiente=true) y sí bloquea con parámetro=true', async () => {
      const prevEnv = process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
      const now = new Date('2026-12-10T15:00:00Z');
      const ret: any = {
        id: 'ret-3p',
        ...scope,
        rentalId: 'rent-1',
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        vehiclePlate: 'QAR-201',
        customerName: 'Cliente QA',
        status: 'CIERRE_FINANCIERO',
        custodyHolder: 'EMPRESA',
        customerPresent: false,
        holderNotificationSent: false,
        damages: [],
        immobilizationCharges: [],
        scheduledAt: now,
        receivedAt: now,
        inspectedAt: now,
        closedAt: null,
        closedBy: null,
        finalSettlementAmount: 0,
        notes: null,
        createdAt: now,
        createdBy: 'uid-1',
        updatedAt: now,
        updatedBy: 'uid-1',
        version: 4,
      };
      const buildCloseHandler = () =>
        new CloseReturnHandler(
          { authorize: jest.fn().mockResolvedValue({ context: baseContext, scope }) } as any,
          {
            findById: jest.fn().mockResolvedValue(ret),
            update: jest.fn().mockResolvedValue({ ...ret, status: 'CERRADA', closedAt: now, closedBy: 'uid-1', version: 5 }),
          } as any,
          {
            findById: jest.fn().mockResolvedValue({ id: 'rent-1', status: 'RETURN_IN_PROGRESS', version: 3, contract: {} }),
            transitionStatus: jest.fn().mockResolvedValue({}),
          } as any,
          { updateStatus: jest.fn().mockResolvedValue({}) } as any,
          { run: async (fn: any) => fn({}) } as any,
          { now: () => now } as any,
          { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
          { publish: jest.fn().mockResolvedValue(undefined) } as any,
          { findOpenIncidentIds: jest.fn().mockResolvedValue([]) } as any,
          { releaseRentalCommitment: jest.fn().mockResolvedValue(1) } as any,
        );

      try {
        delete process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
        const closed = await buildCloseHandler().execute(new CloseReturnCommand('ret-3p', 'uid-1', 'comp-1', 'branch-1', 4));
        expect(toReturnResponse(closed).notificacionTitularPendiente).toBe(true);

        process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION = 'true';
        await expect(
          buildCloseHandler().execute(new CloseReturnCommand('ret-3p', 'uid-1', 'comp-1', 'branch-1', 4)),
        ).rejects.toBeInstanceOf(HolderNotificationRequiredError);
      } finally {
        if (prevEnv === undefined) delete process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION;
        else process.env.DEVOLUCION_TERCERO_REQUIERE_NOTIFICACION = prevEnv;
      }
    });
  });

  describe('H-N1b, H-N21 y Punto 9 (video 360°)', () => {
    it('H-N1b: devuelve etiquetas en español junto al enum de evidencia', () => {
      expect(evidenceZoneLabel('FUEL_LEVEL')).toBe('Nivel de combustible');
      expect(evidenceZoneLabel('ODOMETER')).toBe('Odómetro');
      expect(evidenceZoneLabel('MTC')).toBe('Consulta MTC');
      expect(evidenceZoneLabel('BIOMETRIC_SHEET')).toBe('Hoja biométrica');
      expect(evidenceZoneLabel('ALCOHOL_TEST')).toBe('Prueba de alcoholemia');

      const mapped = toReturnEvidenceResponse({
        id: 'ev-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-1',
        type: 'PHOTO',
        zone: 'ODOMETER',
        objectUrl: 'https://signed/odo.jpg',
        uploadedBy: 'uid-1',
        uploadedAt: new Date('2026-12-10T10:00:00Z'),
      });
      expect(mapped.etiqueta).toBe('Odómetro');
    });

    it('H-N21: incluye registradoPor y registradoEn solo cuando el rol tiene AUDIT.VIEW_ACTORS', async () => {
      const createdAt = new Date('2026-12-10T12:00:00.000Z');
      const rental: any = {
        id: 'r1',
        ...scope,
        inquiryId: null,
        reservationId: null,
        customerId: 'c1',
        customerName: 'Ana',
        customerDocNumber: '12345678',
        vehicleId: 'v1',
        vehiclePlate: 'ABC-123',
        vehicleBrand: 'Kia',
        vehicleModel: 'Rio',
        vehicleDepositMinimum: 800,
        planCode: 'NORMAL',
        status: 'DRAFT',
        startAt: null,
        expectedEndAt: null,
        alcoholTestResult: null,
        createdAt,
        createdBy: 'uid-ger',
        createdByName: 'María Gerencia',
        updatedAt: createdAt,
        updatedBy: 'uid-ger',
        version: 1,
      };
      const withActors = toRentalResponse(rental, { canViewActors: true });
      const withoutActors = toRentalResponse(rental, { canViewActors: false });
      expect(withActors.registradoPor).toEqual({
        id: 'uid-ger',
        correo: null,
        nombre: 'María Gerencia',
      });
      expect(withActors.registradoEn).toBe('2026-12-10T12:00:00.000Z');
      expect(withoutActors.registradoPor).toBeUndefined();
      expect(withoutActors.registradoEn).toBeUndefined();

      const movement = {
        id: 'mov-1',
        source: 'RENT' as const,
        amount: 760,
        currency: 'PEN',
        method: 'TRANSFERENCIA',
        operationNumber: 'OP-1',
        payerName: 'Ana',
        payerDocumentNumber: null,
        voucherUrl: 'https://v',
        registeredAt: createdAt,
        registeredBy: 'uid-op',
        reservationId: null,
        rentalId: 'r1',
        clientName: 'Ana',
        vehiclePlate: 'ABC-123',
      };
      const movHandlerAllow = new ListPaymentMovementsHandler(
        { authorize: jest.fn().mockResolvedValue({ context: baseContext, scope: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' } }) } as any,
        { list: jest.fn().mockResolvedValue({ data: [movement], total: 1 }) } as any,
        { isAllowed: jest.fn().mockResolvedValue(true) } as any,
        { resolveNames: jest.fn().mockResolvedValue(new Map([['uid-op', 'Luis Operador']])) } as any,
      );
      const allowedRes = await movHandlerAllow.execute(new ListPaymentMovementsQuery('uid-1', 'comp-1', 'branch-1'));
      expect(allowedRes.data[0].registradoPor).toEqual({
        id: 'uid-op',
        correo: null,
        nombre: 'Luis Operador',
      });
      expect(allowedRes.data[0].registradoEn).toBe('2026-12-10T12:00:00.000Z');

      const movHandlerDeny = new ListPaymentMovementsHandler(
        { authorize: jest.fn().mockResolvedValue({ context: baseContext, scope: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' } }) } as any,
        { list: jest.fn().mockResolvedValue({ data: [movement], total: 1 }) } as any,
        { isAllowed: jest.fn().mockResolvedValue(false) } as any,
        { resolveNames: jest.fn() } as any,
      );
      const deniedRes = await movHandlerDeny.execute(new ListPaymentMovementsQuery('uid-1', 'comp-1', 'branch-1'));
      expect(deniedRes.data[0].registradoPor).toBeUndefined();

      const svc = new RegisteredByAuditService(
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { isAllowed: jest.fn().mockResolvedValue(true) } as any,
        { resolveNames: jest.fn().mockResolvedValue(new Map([['uid-x', 'Pedro']])) } as any,
      );
      expect(await svc.canViewActors({ firebaseUid: 'uid-1', companyId: 'comp-1', branchId: 'branch-1' })).toBe(true);
      expect(
        svc.format({
          createdBy: 'uid-x',
          createdAt,
          namesMap: new Map([['uid-x', 'Pedro']]),
        }),
      ).toEqual({
        registradoPor: { id: 'uid-x', correo: null, nombre: 'Pedro' },
        registradoEn: '2026-12-10T12:00:00.000Z',
      });
    });

    it('Punto 9: acepta video 360° de 2 s por defecto y lo rechaza solo si RESERVA_VIDEO_360_MIN_SEGUNDOS está activo', async () => {
      const prevEnv = process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS;
      const handler = new RecordReservationDocumentHandler(
        { record: jest.fn().mockResolvedValue({ id: 'doc-1', documentType: 'VIDEO_360', objectUrl: 'gs://b/v.mp4' }) } as any,
        { findById: jest.fn().mockResolvedValue({ id: 'res-1' }) } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
      );
      try {
        delete process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS;
        await expect(
          handler.execute({
            firebaseUid: 'uid-1',
            companyId: 'comp-1',
            branchId: 'branch-1',
            reservationId: 'res-1',
            documentType: 'VIDEO_360',
            objectUrl: 'https://storage.googleapis.com/kairos-test/video360.mp4',
            durationSeconds: 2,
          }),
        ).resolves.toMatchObject({ id: 'doc-1' });

        process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS = '300';
        await expect(
          handler.execute({
            firebaseUid: 'uid-1',
            companyId: 'comp-1',
            branchId: 'branch-1',
            reservationId: 'res-1',
            documentType: 'VIDEO_360',
            objectUrl: 'https://storage.googleapis.com/kairos-test/video360.mp4',
            durationSeconds: 2,
          }),
        ).rejects.toThrow();
      } finally {
        if (prevEnv === undefined) delete process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS;
        else process.env.RESERVA_VIDEO_360_MIN_SEGUNDOS = prevEnv;
      }
    });
  });

  describe('H-D4, H-D5 y Punto 3: responsabilidad opcional para titular, excedente sobre garantía y resolucionGarantia', () => {
    it('H-D4: documento de responsabilidad opcional para titular, obligatorio para tercero y parametrizable con DEVOLUCION_RESPONSABILIDAD_SIEMPRE', async () => {
      const prevEnv = process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;
      try {
        delete process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;
        expect(isResponsibilityDocumentRequired({ customerPresent: true, returnIdentityMatchesHolder: true })).toBe(false);
        expect(isResponsibilityDocumentRequired({ customerPresent: false, returnIdentityMatchesHolder: false })).toBe(true);

        const buildHandler = (recordOverrides: Record<string, unknown>) => {
          const baseRet: any = {
            id: 'ret-hd4',
            ...scope,
            rentalId: 'rent-1',
            vehicleId: 'veh-1',
            customerId: 'cust-1',
            vehiclePlate: 'QAR-201',
            customerName: 'Cliente QA',
            status: 'INSPECCION',
            custodyHolder: 'VELOXRENT',
            customerPresent: true,
            returnIdentityMatchesHolder: true,
            scheduledAt: new Date(),
            receivedAt: new Date(),
            inspectedAt: null,
            closedAt: null,
            closedBy: null,
            finalSettlementAmount: null,
            notes: null,
            createdAt: new Date(),
            createdBy: 'uid-1',
            updatedAt: new Date(),
            updatedBy: 'uid-1',
            version: 2,
            ...recordOverrides,
          };
          const update = jest.fn(async (input: any) => ({ ...baseRet, ...input, version: baseRet.version + 1 }));
          const handler = new CompleteInspectionHandler(
            { authorize: jest.fn().mockResolvedValue({ context: baseContext, scope: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' } }) } as any,
            {
              findById: jest.fn().mockResolvedValue(baseRet),
              countEvidenceByType: jest.fn().mockResolvedValue({ photos: 35, videos: 3 }),
              update,
            } as any,
            { run: async (fn: any) => fn({}) } as any,
            { now: () => new Date('2026-12-10T15:00:00.000Z') } as any,
            { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
            { publish: jest.fn().mockResolvedValue(undefined) } as any,
          );
          return { handler, update, baseRet };
        };

        // 1. Titular sin documento -> permitido y responsabilidadRequerida = false
        const titular = buildHandler({ customerPresent: true, returnIdentityMatchesHolder: true });
        const titularRes = await titular.handler.execute(
          new CompleteInspectionCommand('ret-hd4', 'uid-1', 'comp-1', 'branch-1', 2, false),
        );
        expect(titularRes.status).toBe('SIN_DANOS');
        expect(toReturnResponse(titularRes).responsabilidadRequerida).toBe(false);

        // 2. Tercero sin documento -> 422 MISSING_RESPONSIBILITY_DOCUMENT y responsabilidadRequerida = true
        const tercero = buildHandler({ customerPresent: false, returnIdentityMatchesHolder: false });
        expect(toReturnResponse(tercero.baseRet).responsabilidadRequerida).toBe(true);
        await expect(
          tercero.handler.execute(new CompleteInspectionCommand('ret-hd4', 'uid-1', 'comp-1', 'branch-1', 2, false)),
        ).rejects.toBeInstanceOf(MissingResponsibilityDocumentError);

        // 3. Con parámetro DEVOLUCION_RESPONSABILIDAD_SIEMPRE=true exige documento también al titular
        process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE = 'true';
        expect(isResponsibilityDocumentRequired({ customerPresent: true, returnIdentityMatchesHolder: true })).toBe(true);
        await expect(
          titular.handler.execute(new CompleteInspectionCommand('ret-hd4', 'uid-1', 'comp-1', 'branch-1', 2, false)),
        ).rejects.toBeInstanceOf(MissingResponsibilityDocumentError);
      } finally {
        if (prevEnv === undefined) delete process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE;
        else process.env.DEVOLUCION_RESPONSABILIDAD_SIEMPRE = prevEnv;
      }
    });

    it('H-D5 + Punto 3: garantía S/ 800 vs cargos S/ 970 (daño S/ 900 + combustible S/ 70) -> retiene 800, devuelve 0, crea cargo pendiente S/ 170 y resolucionGarantia=RETENER_TODO', async () => {
      const upsertPendingCharges = jest.fn(async (charges: any[]) =>
        charges.map((c, idx) => ({ id: `pc-exc-${idx + 1}`, ...c, status: 'PENDING', createdAt: new Date() })),
      );
      const ret: any = {
        id: 'ret-hd5',
        ...scope,
        rentalId: 'rent-hd5',
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        vehiclePlate: 'QAR-201',
        customerName: 'Cliente Extranjero QA',
        status: 'CON_DANOS',
        custodyHolder: 'VELOXRENT',
        customerPresent: true,
        depositRequired: true,
        rentalDeposit: { originalAmount: 800, reservationCreditAmount: 300, paymentAmount: 500, status: 'HELD' },
        fuelPenaltyAmount: 70,
        damages: [{ id: 'dmg-1', origin: 'TECHNICAL', severity: 'GRAVE', estimatedAmount: 900, description: 'Daño grave motor', status: 'VALORIZADO', createdAt: new Date() }],
        immobilizationCharges: [],
        scheduledAt: new Date(),
        receivedAt: new Date(),
        inspectedAt: new Date(),
        closedAt: null,
        closedBy: null,
        finalSettlementAmount: null,
        notes: null,
        createdAt: new Date(),
        createdBy: 'uid-1',
        updatedAt: new Date(),
        updatedBy: 'uid-1',
        version: 3,
      };
      const handler = new CloseFinancialHandler(
        { authorize: jest.fn().mockResolvedValue({ context: baseContext, scope: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1' } }) } as any,
        {
          findById: jest.fn().mockResolvedValue(ret),
          update: jest.fn(async (input: any) => ({ ...ret, ...input, version: 4 })),
          upsertPendingCharges,
        } as any,
        {
          findById: jest.fn().mockResolvedValue({
            id: 'rent-hd5',
            contract: { depositRequired: true },
            deposit: { originalAmount: 800, reservationCreditAmount: 300, paymentAmount: 500, status: 'HELD' },
          }),
        } as any,
        { settleDeposit: jest.fn().mockResolvedValue({ applied: true }) } as any,
        { run: async (fn: any) => fn({}) } as any,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as any,
        { publish: jest.fn().mockResolvedValue(undefined) } as any,
        { findOpenIncidentIds: jest.fn().mockResolvedValue([]) } as any,
      );

      const closed = await handler.execute(
        new CloseFinancialCommand('ret-hd5', 'uid-1', 'comp-1', 'branch-1', 3, 0, 800),
      );
      expect(upsertPendingCharges).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            concept: 'EXCEDENTE_GARANTIA',
            description: 'Saldo por daños y multas que excede la garantía',
            amount: 170,
            currency: 'PEN',
          }),
        ],
        expect.anything(),
      );
      const dto = toReturnResponse(closed);
      expect(dto.guaranteeAmount).toBe(800);
      expect(dto.retainedAmount).toBe(800);
      expect(dto.refundedAmount).toBe(0);
      expect(dto.saldoPendienteCobro).toEqual({ monto: 170, moneda: 'PEN' });
      expect(dto.cargosAparte).toHaveLength(1);
      expect(dto.cargosAparte[0]).toMatchObject({
        concepto: 'EXCEDENTE_GARANTIA',
        monto: 170,
        estado: 'PENDING',
      });
      expect(dto.resolucionGarantia).toBe('RETENER_TODO');
    });

    it('H-D5 + Punto 3: cargos menores a la garantía (200 vs 800) -> saldoPendienteCobro=0, sin cargo aparte, resolucionGarantia=LIBERAR; sin garantía -> SIN_GARANTIA', () => {
      expect(
        resolveGuaranteeResolution({ depositRequired: true, guaranteeAmount: 800, refundedAmount: 600, totalCharges: 200 }),
      ).toBe('LIBERAR');
      expect(
        resolveGuaranteeResolution({ depositRequired: true, guaranteeAmount: 800, refundedAmount: 0, totalCharges: 970 }),
      ).toBe('RETENER_TODO');
      expect(
        resolveGuaranteeResolution({ depositRequired: false, guaranteeAmount: null, refundedAmount: null }),
      ).toBe('SIN_GARANTIA');
    });
  });

  describe('Ronda 3 post-deploy (C1, C3, C4)', () => {
    it('C1 + C4: GetRentalHandler expone 2 líneas (ALQUILER 300 + SERVICIO_CONDUCTOR 160 = 460) si existe línea persistida, y omite conductor en alquileres antiguos formalizados sin línea', async () => {
      const startAt = new Date('2026-12-10T10:00:00.000Z');
      const expectedEndAt = new Date('2026-12-12T10:00:00.000Z');
      const baseVehicle = { id: 'veh-1', dailyRate: 150, rateNormal: 150, ratePlus: 180, rateLibre: 220 };

      // 1) Alquiler nuevo formalizado con línea SERVICIO_CONDUCTOR persistida (300 + 160 = 460)
      const newRental: any = {
        id: 'rent-c1',
        ...scope,
        vehicleId: 'veh-1',
        customerId: 'cust-1',
        planCode: 'NORMAL',
        status: 'PENDING_DELIVERY',
        startAt,
        expectedEndAt,
        companyDriverDailyRate: '80.00',
        contract: { depositRequired: false, contractVariant: 'NATURAL_WITH_DRIVER' },
        chargeLines: [
          {
            id: 'cl-1',
            concept: 'SERVICIO_CONDUCTOR',
            dailyRate: '80.00',
            days: 2,
            subtotal: '160.00',
            currency: 'PEN',
            registeredBy: 'uid-1',
            registeredAt: startAt,
          },
        ],
        createdAt: startAt,
        createdBy: 'uid-1',
        updatedAt: startAt,
        updatedBy: 'uid-1',
        version: 4,
      };
      const handlerNew = new GetRentalHandler(
        {
          findById: jest.fn().mockResolvedValue(newRental),
          listExtensionsByRentalId: jest.fn().mockResolvedValue([]),
          findVehicleById: jest.fn().mockResolvedValue(baseVehicle),
        } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
      );
      const resNew = await handlerNew.execute(new GetRentalQuery('rent-c1', 'uid-1', 'comp-1', 'branch-1'));
      expect(resNew.chargeBreakdown?.totalExpected).toBe(460);
      expect(resNew.chargeBreakdown?.lines.map((l) => l.concepto)).toEqual(['ALQUILER', 'SERVICIO_CONDUCTOR']);
      expect(resNew.chargeBreakdown?.summaryText).toBe(
        'Alquiler S/ 300.00 · Servicio de conductor S/ 160.00 (S/ 80.00 × 2 días) · Total cobrado S/ 460.00',
      );

      // 2) C4: Alquiler antiguo formalizado (como CASA-000009) sin línea SERVICIO_CONDUCTOR persistida -> solo ALQUILER (600)
      const legacyRental: any = {
        ...newRental,
        id: 'rent-c4-legacy',
        status: 'CLOSED',
        chargeLines: [],
      };
      const handlerLegacy = new GetRentalHandler(
        {
          findById: jest.fn().mockResolvedValue(legacyRental),
          listExtensionsByRentalId: jest.fn().mockResolvedValue([]),
          findVehicleById: jest.fn().mockResolvedValue({ ...baseVehicle, dailyRate: 300, rateNormal: 300 }),
        } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
      );
      const resLegacy = await handlerLegacy.execute(new GetRentalQuery('rent-c4-legacy', 'uid-1', 'comp-1', 'branch-1'));
      expect(resLegacy.chargeBreakdown?.totalExpected).toBe(600);
      expect(resLegacy.chargeBreakdown?.lines.map((l) => l.concepto)).toEqual(['ALQUILER']);
      expect(resLegacy.chargeBreakdown?.summaryText).toBe('Alquiler S/ 600.00 · Total cobrado S/ 600.00');
    });

    it('C3: alta directa y registro rápido de cliente guardan createdBy y createdByName', async () => {
      const createDirect = jest.fn(async (d: any) => ({ id: 'cust-dir', ...d, createdAt: new Date(), updatedAt: new Date() }));
      const directHandler = new CreateCustomerHandler(
        { findByDocument: jest.fn().mockResolvedValue(null), create: createDirect } as any,
        { authorize: jest.fn().mockResolvedValue({ context: baseContext }) } as any,
        { resolveName: jest.fn().mockResolvedValue('Ana Operaciones') } as any,
      );
      await directHandler.execute(
        new CreateCustomerCommand('uid-ana', 'comp-1', 'branch-1', 'Cliente Nuevo QA', 'DNI', '71234567', 'PERUANO', null, null, null, null),
      );
      expect(createDirect).toHaveBeenCalledWith(
        expect.objectContaining({ createdBy: 'uid-ana', createdByName: 'Ana Operaciones' }),
      );

      const createQuickCustomer = jest.fn(async () => ({ id: 'cust-quick', organizationId: 'org-1', operatingCompanyId: 'comp-1', fullName: 'Cliente Rápido QA', nationality: 'PERUANO', countryEntryDate: null }));
      const quickHandler = new CompleteQuickInquiryHandler(
        {
          findById: jest.fn().mockResolvedValue({ id: 'inq-1', status: 'SOLO_PRECIO', version: 1 }),
          findCustomerByDocument: jest.fn().mockResolvedValue(null),
          createCustomer: createQuickCustomer,
          completeQuick: jest.fn().mockResolvedValue({ id: 'inq-1', status: 'REGISTRADA' }),
        } as any,
        { authorize: jest.fn().mockResolvedValue(baseContext) } as any,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as any,
        { now: () => new Date('2026-12-10T18:00:00.000Z') } as any,
        { resolveName: jest.fn().mockResolvedValue('Luis Rápido') } as any,
      );
      await quickHandler.execute(
        new CompleteQuickInquiryCommand('uid-luis', 'comp-1', 'branch-1', 'inq-1', 1, { destination: 'Paracas', estimatedDays: 2 }, undefined, {
          fullName: 'Cliente Rápido QA',
          documentType: 'DNI',
          documentNumber: '72345678',
          nationality: 'PERUANO',
        }),
      );
      expect(createQuickCustomer).toHaveBeenCalledWith(
        expect.objectContaining({ createdBy: 'uid-luis', createdByName: 'Luis Rápido' }),
      );
    });

    it('Flota sin monto de reserva por unidad: F-01 valida siempre contra el parámetro global del sistema (p. ej. S/ 350)', () => {
      expect(() => assertReservationWithinGuarantee('350.00', 500)).not.toThrow();
      expect(() => assertReservationWithinGuarantee('350.00', 350)).not.toThrow();
      expect(() => assertReservationWithinGuarantee('350.00', 300)).toThrow(ReservationExceedsGuaranteeError);
      expect(() => assertReservationWithinGuarantee('350.00', 200)).toThrow(ReservationExceedsGuaranteeError);
    });
  });
});
