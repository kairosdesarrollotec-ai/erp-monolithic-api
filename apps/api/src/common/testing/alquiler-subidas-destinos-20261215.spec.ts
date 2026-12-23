import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  customerDocumentSlotsFor,
  isCustomerDocumentType,
  missingCustomerDocumentSlots,
} from '../domain/customer-document-catalog';
import {
  formatFileTooLargeMessage,
  formatVideoTooShortMessage,
  getUploadRulesCatalog,
} from '../domain/upload-rules';
import { UploadRulesController } from '../http/upload-rules.controller';
import {
  InvalidVehiclePlateFormatError,
  normalizeAndValidatePlate,
  normalizePlateForLookup,
} from '../../modules/fleet/domain/plate-normalizer';
import { CorrectVehiclePlateHandler } from '../../modules/fleet/application/commands/correct-vehicle-plate.handler';
import {
  FuelMaxLinesRequiredError,
  VehicleHasActiveCommitmentError,
  VehiclePlateAlreadyExistsError,
} from '../../modules/fleet/domain/fleet-errors';
import { toReservationResponse } from '../../modules/reservations/presentation/http/reservation.mapper';
import {
  parseDestinationsCsv,
  resolveExpectedPlates,
  seedDestinations,
} from '../../../prisma/seed-destinations';
import {
  buildCleanupPlan,
  executeCleanupPlan,
  hasTestMarker,
  validateCleanupArgs,
} from '../../../../../scripts/ops/cleanup-test-data.lib';

describe('Fixes 2026-12-15 (API): A1, A2, A3, A4, B, C y D', () => {
  describe('A1 — Catálogo unificado de documentos y compatibilidad hacia atrás', () => {
    it('peruano exige los 5 documentos (DNI anverso/reverso, licencia anverso/reverso, recibo)', () => {
      const slots = customerDocumentSlotsFor('PERUANO', 'DNI');
      expect(slots.map((s) => s.code)).toEqual([
        'DNI_FRONT',
        'DNI_BACK',
        'LICENSE_FRONT',
        'LICENSE_BACK',
        'UTILITY_BILL',
      ]);
      expect(
        missingCustomerDocumentSlots('PERUANO', ['DNI_FRONT', 'LICENSE_FRONT', 'UTILITY_BILL'], 'DNI').map((s) => s.code),
      ).toEqual(['DNI_BACK', 'LICENSE_BACK']);
      expect(
        missingCustomerDocumentSlots(
          'PERUANO',
          ['DNI_FRONT', 'DNI_BACK', 'LICENSE_FRONT', 'LICENSE_BACK', 'UTILITY_BILL'],
          'DNI',
        ),
      ).toEqual([]);
    });

    it('mantiene compatibilidad hacia atrás con reservas antiguas de 1 solo DNI/licencia/recibo', () => {
      expect(
        missingCustomerDocumentSlots('PERUANO', ['ID_DOCUMENT', 'LICENSE', 'PROOF_OF_ADDRESS'], 'DNI'),
      ).toEqual([]);
      expect(
        missingCustomerDocumentSlots('EXTRANJERO', ['PASSPORT', 'DRIVER_LICENSE', 'LODGING_PROOF'], 'PASAPORTE'),
      ).toEqual([]);
    });

    it('distingue documentos del cliente reutilizables de los exclusivos de reserva', () => {
      expect(isCustomerDocumentType('DNI_FRONT')).toBe(true);
      expect(isCustomerDocumentType('LICENSE_BACK')).toBe(true);
      expect(isCustomerDocumentType('UTILITY_BILL')).toBe(true);
      expect(isCustomerDocumentType('PAYMENT_VOUCHER')).toBe(false);
      expect(isCustomerDocumentType('VIDEO_360')).toBe(false);
      expect(isCustomerDocumentType('SIGNED_ACCEPTANCE')).toBe(false);
    });
  });

  describe('A2 — missingRequirements y etiquetas legibles en Reserva', () => {
    it('expone missingRequirementLabels con cada documento faltante y requisitos remotos', () => {
      const resp = toReservationResponse({
        id: 'res-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        branchId: 'br-1',
        inquiryId: 'inq-1',
        customerId: 'cust-1',
        customerName: 'Cliente Prueba',
        customerNationality: 'PERUANO',
        customerDocumentType: 'DNI',
        uploadedDocumentTypes: ['DNI_FRONT', 'UTILITY_BILL'],
        vehicleId: 'veh-1',
        vehiclePlate: 'DOY-704',
        vehicleLabel: 'Toyota Hilux - DOY-704',
        status: 'DRAFT',
        channelMode: 'VIRTUAL',
        canComeToOffice: false,
        customerLocation: 'FUERA_DE_AYACUCHO',
        startAt: new Date('2026-12-20T14:00:00Z'),
        endAt: new Date('2026-12-22T14:00:00Z'),
        requiredPaymentAmount: '300.00',
        currency: 'PEN',
        paymentPolicyVersion: 1,
        paymentValidatedAt: null,
        documentsCompletedAt: null,
        video360Uploaded: false,
        signedAcceptanceUploaded: false,
        confirmedAt: null,
        createdAt: new Date('2026-12-15T10:00:00Z'),
        createdBy: 'uid-1',
        version: 1,
      });

      expect(resp.requirements.missingDocuments).toEqual([
        'DNI_BACK',
        'LICENSE_FRONT',
        'LICENSE_BACK',
        'RESERVATION_CONTRACT',
        'RESERVATION_POLICIES_SIGNED',
        'VIDEO_SENT_CONFIRMATION',
        'SIGNED_ACCEPTANCE',
      ]);
      expect(resp.missingRequirementLabels).toEqual([
        'Pago de reserva (PEN 300.00)',
        'DNI (reverso)',
        'Licencia de conducir (anverso)',
        'Licencia de conducir (reverso)',
        'Contrato de reserva firmado',
        'Políticas de reserva leídas y firmadas',
        'Captura de confirmación de que el cliente vio el video del vehículo',
        'Documento de aceptación firmado',
      ]);
    });
  });

  describe('A3 — Corregir placa (normalización O/0, unicidad, bloqueo alquiler activo y auditoría)', () => {
    it('normaliza O/0 según posición (D0Y-704 -> DOY-704, DOY-7O4 -> DOY-704) y rechaza formatos inválidos', () => {
      expect(normalizeAndValidatePlate('d0y-704')).toBe('DOY-704');
      expect(normalizeAndValidatePlate('DOY7O4')).toBe('DOY-704');
      expect(normalizePlateForLookup('D0Y-704')).toBe('DOY-704');
      expect(() => normalizeAndValidatePlate('123-ABC')).toThrow(InvalidVehiclePlateFormatError);
      // Placas con prefijo alfanumérico (formato vigente en Perú)
      expect(normalizeAndValidatePlate('P4C-151')).toBe('P4C-151');
      expect(normalizeAndValidatePlate('p46151')).toBe('P46-151');
      expect(normalizeAndValidatePlate('P04-151')).toBe('P04-151');
      expect(() => normalizeAndValidatePlate('P4C-15A')).toThrow(InvalidVehiclePlateFormatError);
    });

    it('corrige placa con permiso FLEET.CORRECT_PLATE, audita y bloquea si existe alquiler activo o duplicado', async () => {
      const access = {
        authorize: jest.fn().mockResolvedValue({
          context: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'br-1', roleId: 'role-ger' },
          scope: { organizationId: 'org-1', operatingCompanyId: 'comp-1', branchId: 'br-1' },
        }),
      };
      const vehicles = {
        findById: jest
          .fn()
          .mockResolvedValueOnce({ id: 'veh-1', plate: 'D0Y-704', branchId: 'br-1', brand: 'Toyota', model: 'Hilux' })
          .mockResolvedValueOnce({ id: 'veh-1', plate: 'DOY-704', branchId: 'br-1', brand: 'Toyota', model: 'Hilux' }),
      };
      const audit = { recordFleetEvent: jest.fn().mockResolvedValue(undefined) };
      const tx = { vehicle: { update: jest.fn().mockResolvedValue({ id: 'veh-1', plate: 'DOY-704' }) } };
      const prisma = {
        rental: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicle: { findFirst: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn().mockImplementation((fn: any) => fn(tx)),
      };

      const handler = new CorrectVehiclePlateHandler(vehicles as any, access as any, audit as any, prisma as any);
      const updated = await handler.execute({
        firebaseUid: 'uid-ger',
        vehicleId: 'veh-1',
        companyId: 'comp-1',
        branchId: 'br-1',
        plate: 'd0y-704',
        reason: 'Corrección de cero por letra O según tarjeta de propiedad',
      });

      expect(access.authorize).toHaveBeenCalledWith(
        { firebaseUid: 'uid-ger', companyId: 'comp-1', branchId: 'br-1' },
        'CORRECT_PLATE',
      );
      expect(updated.plate).toBe('DOY-704');
      expect(audit.recordFleetEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'VEHICLE_PLATE_CORRECTED',
          vehicleId: 'veh-1',
          changes: expect.objectContaining({ plate: { from: 'D0Y-704', to: 'DOY-704' } }),
        }),
        tx,
      );

      // Bloqueo por alquiler activo
      vehicles.findById.mockResolvedValueOnce({ id: 'veh-1', plate: 'D0Y-704', branchId: 'br-1' });
      prisma.rental.findFirst.mockResolvedValueOnce({ id: 'rent-active' });
      await expect(
        handler.execute({
          firebaseUid: 'uid-ger',
          vehicleId: 'veh-1',
          companyId: 'comp-1',
          branchId: 'br-1',
          plate: 'DOY-704',
          reason: 'Corrección bloqueada',
        }),
      ).rejects.toThrow(VehicleHasActiveCommitmentError);

      // Bloqueo por unicidad
      vehicles.findById.mockResolvedValueOnce({ id: 'veh-1', plate: 'D0Y-704', branchId: 'br-1' });
      prisma.rental.findFirst.mockResolvedValueOnce(null);
      prisma.vehicle.findFirst.mockResolvedValueOnce({ id: 'veh-other' });
      await expect(
        handler.execute({
          firebaseUid: 'uid-ger',
          vehicleId: 'veh-1',
          companyId: 'comp-1',
          branchId: 'br-1',
          plate: 'DOY-704',
          reason: 'Corrección duplicada',
        }),
      ).rejects.toThrow(VehiclePlateAlreadyExistsError);
    });
  });

  describe('A4 — Mensaje detallado de FuelMaxLinesRequiredError', () => {
    it('incluye metadatos de vehículo y campo faltante', () => {
      const err = new FuelMaxLinesRequiredError(
        'El vehículo Hyundai Verna BYF-452 no tiene configurado el «Máximo de líneas del medidor de combustible».',
        { vehicleId: 'veh-1', plate: 'BYF-452', missingField: 'fuelMaxLines' },
      );
      expect(err.code).toBe('FUEL_MAX_LINES_REQUIRED');
      expect(err.extra).toMatchObject({ vehicleId: 'veh-1', plate: 'BYF-452', missingField: 'fuelMaxLines' });
    });
  });

  describe('B — upload-rules, GET /upload-rules, mensajes de error y PNG en evidencias', () => {
    it('expone reglas unificadas con PNG permitido en fotos de evidencia y hints legibles', () => {
      const ctrl = new UploadRulesController();
      const { rules } = ctrl.getAll();
      expect(rules.RENTAL_EVIDENCE_PHOTO.mimeTypes).toContain('image/png');
      expect(rules.RETURN_EVIDENCE_PHOTO.mimeTypes).toContain('image/png');
      expect(rules.RENTAL_EVIDENCE_PHOTO.hint).toBe('(JPG, PNG o WebP · máx. 12 MB)');
      expect(rules.RENTAL_EVIDENCE_VIDEO.hint).toBe('(MP4 o WebM · máx. 200 MB · mínimo 5 min)');
      expect(rules.STEP3_ATTACHMENT.hint).toBe('(PDF, JPG, PNG o WebP · máx. 12 MB)');
      expect(getUploadRulesCatalog().RETURN_EVIDENCE_VIDEO.maxMb).toBe(200);
    });

    it('formatea errores con el valor real y el límite', () => {
      expect(formatFileTooLargeMessage(18 * 1024 * 1024, 12 * 1024 * 1024)).toBe('Pesa 18 MB; el máximo es 12 MB.');
      expect(formatVideoTooShortMessage(6, 300)).toBe('El video duró 0:06; el mínimo es 5:00 (300 s).');
    });
  });

  describe('C — Destinos de Ayacucho (CSV 117 filas, 11 provincias, normalización O/0 e idempotencia)', () => {
    it('parsea exactamente 117 filas y 11 provincias desde destinos_ayacucho.csv con needsReview correcto', () => {
      const csvPath = path.resolve(process.cwd(), 'prisma/data/destinos_ayacucho.csv');
      const rows = parseDestinationsCsv(fs.readFileSync(csvPath, 'utf8'));
      const provinces = new Set(rows.map((r) => r.province));
      expect(rows).toHaveLength(117);
      expect(provinces.size).toBe(11);
      expect(rows.filter((r) => r.distanceKm === null)).toHaveLength(6);
      expect(rows.filter((r) => r.routeType === 'MIXTA')).toHaveLength(2);
      expect(rows.find((r) => r.district === 'Acocro')).toMatchObject({
        province: 'Huamanga',
        distanceKm: 73,
        routeType: 'TROCHA',
        allowAllVehicles: false,
      });
      expect(rows.find((r) => r.district === 'Quinua')?.needsReview).toBe(true);
      expect(resolveExpectedPlates('HILUX DOY-704, COLORADO BUH-937')).toEqual(['DOY-704', 'BUH-937']);
      expect(resolveExpectedPlates('TOYOTA HILUX, COLORADO BUH-937')).toEqual(['BUH-937', 'DOY-704']);
    });

    it('seedDestinations es idempotente, enlaza D0Y-704 con DOY-704 y advierte sin fallar si falta un vehículo', async () => {
      const stored = new Map<string, string>();
      const links = new Set<string>();
      const mockPrisma = {
        vehicle: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'veh-hilux', plate: 'D0Y-704', brand: 'Toyota', model: 'Hilux' },
          ]),
        },
        destination: {
          upsert: jest.fn().mockImplementation(({ where }: any) => {
            const k = `${where.destinations_province_district_unique.province}|${where.destinations_province_district_unique.district}`;
            if (!stored.has(k)) stored.set(k, `dest-${stored.size + 1}`);
            return Promise.resolve({ id: stored.get(k)! });
          }),
        },
        destinationAuthorizedVehicle: {
          createMany: jest.fn().mockImplementation(({ data }: any) => {
            let count = 0;
            for (const item of data) {
              const lk = `${item.destinationId}|${item.vehicleId}`;
              if (!links.has(lk)) {
                links.add(lk);
                count += 1;
              }
            }
            return Promise.resolve({ count });
          }),
        },
      };
      const warn = jest.fn();

      const run1 = await seedDestinations(mockPrisma as any, { logger: { warn, log: jest.fn() } });
      const run2 = await seedDestinations(mockPrisma as any, { logger: { warn, log: jest.fn() } });

      expect(run1.totalRows).toBe(117);
      expect(run1.provincesCount).toBe(11);
      expect(run1.vehicleLinksCreated).toBeGreaterThan(0);
      expect(run2.vehicleLinksCreated).toBe(0); // idempotente
      expect(run1.warnings.some((w) => w.includes('BUH-937'))).toBe(true);
      expect(warn).toHaveBeenCalled();
    });
  });

  describe('D — Limpieza operativa en dry-run con doble validación de marcador PRUEBA/QA', () => {
    it('valida argumentos CLI obligatorios y detecta marcadores PRUEBA/QA', () => {
      expect(() => validateCleanupArgs({ env: undefined, apply: false, idsPath: 'a.json', discover: false })).toThrow();
      expect(() => validateCleanupArgs({ env: 'develop', apply: true, discover: true })).toThrow();
      expect(hasTestMarker('CLIENTE PRUEBA QA 1512 (PRUEBA)')).toBe(true);
      expect(hasTestMarker('PRUEBA-ALQ-QA1512-001')).toBe(true);
      expect(hasTestMarker('Juan Pérez', 'OP-12345')).toBe(false);
    });

    it('en dry-run aprueba registros marcados PRUEBA/QA, omite sin marcador y no borra nada', async () => {
      const mockPrisma = {
        customer: {
          findUnique: jest.fn().mockImplementation(({ where }: any) => {
            if (where.id === 'cust-qa') return Promise.resolve({ id: 'cust-qa', fullName: 'CLIENTE PRUEBA QA 1512 (PRUEBA)', email: 'qa@example.com', documentNumber: '99150012' });
            if (where.id === 'cust-real') return Promise.resolve({ id: 'cust-real', fullName: 'María Real', email: 'maria@example.com', documentNumber: '44556677' });
            return Promise.resolve(null);
          }),
        },
        branchContractSequence: { findMany: jest.fn().mockResolvedValue([{ companyId: 'c1', branchId: 'b1', lastNumber: 1 }]) },
        reservation: { aggregate: jest.fn().mockResolvedValue({ _sum: { paymentAmount: 300 } }) },
        rentalPayment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 360 } }) },
        rentalDeposit: { aggregate: jest.fn().mockResolvedValue({ _sum: { paymentAmount: 1000 } }) },
        returnPendingCharge: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }) },
        $transaction: jest.fn(),
      };

      const { plan, backupRecords } = await buildCleanupPlan(
        mockPrisma as any,
        'main',
        { customerIds: ['cust-qa', 'cust-real'] },
        'dry-run',
      );
      expect(plan.approvedCustomerIds).toEqual(['cust-qa']);
      expect(plan.skipped).toEqual([
        expect.objectContaining({ entityType: 'customer', id: 'cust-real' }),
      ]);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kairos-cleanup-test-'));
      try {
        const res = await executeCleanupPlan(mockPrisma as any, plan, backupRecords, {
          actorUserId: 'russbel',
          outputDir: tmpDir,
        });
        expect(res.reportPath && fs.existsSync(res.reportPath)).toBe(true);
        expect(res.backupPath).toBeUndefined();
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
