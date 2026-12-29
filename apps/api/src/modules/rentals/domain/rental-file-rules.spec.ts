import {
  calculateDepositSettlement,
  computeRentalCosts,
  depositedAmountOf,
  resolveDepositedAmount,
  resolveLiquidationBreakdown,
  buildRequirements,
  buildCompletenessItems,
  summarizeCompleteness,
  rentalPlanIncludedKm,
  rentalPlanName,
} from './rental-file-rules';

describe('rental-file-rules (BR-DEV-GAR-001, BR-DEV-GAR-002, BR-EXP-001)', () => {
  describe('resolveDepositedAmount (BR-DEV-GAR-001: suma de pagos de garantía validados)', () => {
    it('retorna null si el depósito es null o undefined', () => {
      expect(resolveDepositedAmount(null)).toBeNull();
      expect(resolveDepositedAmount(undefined)).toBeNull();
      expect(depositedAmountOf(null)).toBeNull();
    });

    it('alquiler directo: si paymentAmount existe, usa paymentAmount', () => {
      const deposit = {
        originalAmount: 1500,
        reservationCreditAmount: 0,
        paymentAmount: 1500,
      };
      expect(resolveDepositedAmount(deposit)).toBe(1500);
    });

    it('alquiler directo: si paymentAmount es null, retorna null (NO inventa respaldo con originalAmount)', () => {
      const depositSinPagoRegistrado = {
        originalAmount: 1500,
        reservationCreditAmount: 0,
        paymentAmount: null,
      };
      // Regla C-2: si el dato de pago validado no existe, retorna null, no un respaldo inventado
      expect(resolveDepositedAmount(depositSinPagoRegistrado)).toBeNull();
    });

    it('alquiler con reserva: si la reserva cubrió el 100% de la garantía requerida, usa originalAmount', () => {
      const depositCubiertoPorReserva = {
        originalAmount: 1000,
        reservationCreditAmount: 1000,
        paymentAmount: null, // No se cobró nada adicional al formalizar
      };
      expect(resolveDepositedAmount(depositCubiertoPorReserva)).toBe(1000);
    });

    it('alquiler con reserva: si la reserva excedió la garantía, usa originalAmount como tope de garantía', () => {
      const depositExcedente = {
        originalAmount: 800,
        reservationCreditAmount: 1200,
        paymentAmount: null,
      };
      expect(resolveDepositedAmount(depositExcedente)).toBe(800);
    });

    it('alquiler con reserva: si pagó diferencia al formalizar, suma reserva + cobro de formalización', () => {
      const depositConDiferencia = {
        originalAmount: 1500,
        reservationCreditAmount: 500,
        paymentAmount: 1000,
      };
      expect(resolveDepositedAmount(depositConDiferencia)).toBe(1500);
    });

    it('alquiler con reserva: si reserva fue parcial y no se registró cobro de diferencia, retorna el crédito de reserva', () => {
      const depositParcialSinDiferencia = {
        originalAmount: 1500,
        reservationCreditAmount: 500,
        paymentAmount: null,
      };
      expect(resolveDepositedAmount(depositParcialSinDiferencia)).toBe(500);
    });
  });

  describe('calculateDepositSettlement (BR-DEV-GAR-002 / BR-DEV-GAR-008)', () => {
    it('sin depósito ni retención retorna valores nulos', () => {
      const result = calculateDepositSettlement({ deposit: null });
      expect(result).toEqual({
        depositedAmount: null,
        retainedAmount: null,
        returnedAmount: null,
        isSettled: false,
      });
    });

    it('garantía retenida (HELD): returnedAmount es null (no se ha liquidado)', () => {
      const result = calculateDepositSettlement({
        deposit: { originalAmount: 1500, paymentAmount: 1500, status: 'HELD' },
        finalSettlementAmount: 200,
      });
      expect(result.depositedAmount).toBe(1500);
      expect(result.retainedAmount).toBe(200);
      expect(result.returnedAmount).toBeNull();
      expect(result.isSettled).toBe(false);
    });

    it('garantía liquidada (RETURNED / PARTIALLY_RETAINED): returnedAmount = depositedAmount - retainedAmount', () => {
      const result = calculateDepositSettlement({
        deposit: { originalAmount: 1500, paymentAmount: 1500, status: 'PARTIALLY_RETAINED' },
        finalSettlementAmount: 300,
      });
      expect(result.depositedAmount).toBe(1500);
      expect(result.retainedAmount).toBe(300);
      expect(result.returnedAmount).toBe(1200);
      expect(result.isSettled).toBe(true);
    });

    it('garantía liquidada con retención total (RETAINED): returnedAmount = 0 con piso en 0', () => {
      const result = calculateDepositSettlement({
        deposit: { originalAmount: 1500, paymentAmount: 1500, status: 'RETAINED' },
        finalSettlementAmount: 1800, // Daños superiores a la garantía depositada
      });
      expect(result.depositedAmount).toBe(1500);
      expect(result.retainedAmount).toBe(1800);
      // Tope por garantía depositada: piso en 0, no devuelve saldo negativo
      expect(result.returnedAmount).toBe(0);
      expect(result.isSettled).toBe(true);
    });
  });

  describe('R4: resolveLiquidationBreakdown (todos los casos de borde)', () => {
    it('1) sin garantía (conductor de la empresa): todos null', () => {
      const res = resolveLiquidationBreakdown({
        depositRequired: false,
        deposit: null,
        finalSettlementAmount: 0,
        returnStatus: 'CERRADA',
      });
      expect(res).toEqual({
        guaranteeAmount: null,
        retainedAmount: null,
        refundedAmount: null,
        extraToCollect: null,
        isSettled: false,
      });
    });

    it('2) garantía retenida por completo (800 / 800): refundedAmount = 0, extraToCollect = 0', () => {
      const res = resolveLiquidationBreakdown({
        depositRequired: true,
        deposit: { originalAmount: 800, paymentAmount: 800, status: 'RETAINED' },
        finalSettlementAmount: 800,
        returnStatus: 'CERRADA',
      });
      expect(res).toEqual({
        guaranteeAmount: 800,
        retainedAmount: 800,
        refundedAmount: 0,
        extraToCollect: 0,
        isSettled: true,
      });
    });

    it('3) cobro adicional (retenido 950 > depósito 800): refundedAmount = 0, extraToCollect = 150', () => {
      const res = resolveLiquidationBreakdown({
        depositRequired: true,
        deposit: { originalAmount: 800, paymentAmount: 800, status: 'RETAINED' },
        finalSettlementAmount: 950,
        returnStatus: 'CERRADA',
      });
      expect(res).toEqual({
        guaranteeAmount: 800,
        retainedAmount: 950,
        refundedAmount: 0,
        extraToCollect: 150,
        isSettled: true,
      });
    });

    it('4) garantía ya liquidada (RETAINED) antes de la devolución con finalSettlementAmount = 0 o null: retainedAmount = 800, refundedAmount = 0', () => {
      for (const settlementVal of [null, 0] as const) {
        const res = resolveLiquidationBreakdown({
          depositRequired: true,
          deposit: { originalAmount: 800, paymentAmount: 800, status: 'RETAINED' },
          finalSettlementAmount: settlementVal,
          returnStatus: 'CERRADA',
        });
        expect(res).toEqual({
          guaranteeAmount: 800,
          retainedAmount: 800,
          refundedAmount: 0,
          extraToCollect: 0,
          isSettled: true,
        });
      }
    });

    it('5) devolución aún sin cerrar (INSPECCION, deposit HELD, finalSettlementAmount null): retainedAmount/refundedAmount/extraToCollect son null (no 0)', () => {
      const res = resolveLiquidationBreakdown({
        depositRequired: true,
        deposit: { originalAmount: 800, paymentAmount: 800, status: 'HELD' },
        finalSettlementAmount: null,
        returnStatus: 'INSPECCION',
      });
      expect(res).toEqual({
        guaranteeAmount: 800,
        retainedAmount: null,
        refundedAmount: null,
        extraToCollect: null,
        isSettled: false,
      });
    });
  });

  describe('computeRentalCosts & plans', () => {
    it('calcula tarifa y total según días y extras', () => {
      const costs = computeRentalCosts({
        planCode: 'NORMAL',
        vehicle: { dailyRate: 100, rateNormal: 100, ratePlus: 120, rateLibre: 150 },
        startAt: new Date('2026-10-01T10:00:00Z'),
        expectedEndAt: new Date('2026-10-04T10:00:00Z'),
        airportServiceAmount: 50,
        lateFee: 20,
        fuelPenalty: 30,
      });
      expect(costs.dailyRate).toBe(100);
      expect(costs.daysCount).toBe(3);
      expect(costs.rentalTotal).toBe(300);
      expect(costs.totalCost).toBe(400); // 300 + 50 + 20 + 30
    });

    it('rentalPlanName y rentalPlanIncludedKm resuelven correctamente', () => {
      expect(rentalPlanName('NORMAL')).toBe('Plan Normal');
      expect(rentalPlanName('PLUS')).toBe('Plan Plus');
      expect(rentalPlanName('LIBRE')).toBe('Plan Libre');
      expect(rentalPlanIncludedKm('NORMAL')).toBe(200);
      expect(rentalPlanIncludedKm('PLUS')).toBe(300);
      expect(rentalPlanIncludedKm('LIBRE')).toBeNull();
    });
  });

  describe('buildRequirements según nacionalidad', () => {
    it('cliente peruano exige DNI, licencia y comprobante de domicilio', () => {
      const reqs = buildRequirements({
        nationality: 'PERUANO',
        hasEntryDate: false,
        urlByDocumentType: new Map([['ID_DOCUMENT', 'https://dni.jpg']]),
      });
      expect(reqs).toHaveLength(3);
      expect(reqs.find((r) => r.code === 'IDENTITY_DOCUMENT')?.status).toBe('PRESENT');
      expect(reqs.find((r) => r.code === 'DRIVER_LICENSE')?.status).toBe('MISSING');
      expect(reqs.find((r) => r.code === 'ADDRESS_PROOF')?.status).toBe('MISSING');
    });

    it('cliente extranjero exige pasaporte/TAM, licencia, hospedaje y fecha ingreso', () => {
      const reqs = buildRequirements({
        nationality: 'EXTRANJERO',
        hasEntryDate: true,
        urlByDocumentType: new Map(),
      });
      expect(reqs).toHaveLength(4);
      expect(reqs.map((r) => r.code)).toEqual([
        'IDENTITY_DOCUMENT',
        'DRIVER_LICENSE',
        'ADDRESS_PROOF',
        'ENTRY_DATE',
      ]);
    });
  });

  describe('completitud del expediente (summarizeCompleteness)', () => {
    it('calcula porcentaje y conteo de ítems presentes vs requeridos', () => {
      const items = [
        { key: 'DOC_1', label: 'Doc 1', status: 'PRESENT' as const, details: null },
        { key: 'DOC_2', label: 'Doc 2', status: 'PRESENT' as const, details: null },
        { key: 'DOC_3', label: 'Doc 3', status: 'MISSING' as const, details: null },
        { key: 'DOC_4', label: 'Doc 4', status: 'NOT_APPLICABLE' as const, details: null },
      ];
      const summary = summarizeCompleteness(items);
      expect(summary.presentCount).toBe(2);
      expect(summary.requiredCount).toBe(3); // excluye NOT_APPLICABLE
      expect(summary.percentage).toBe(0.67);
      expect(summary.items).toHaveLength(4);
    });
  });

  describe('acta y voucher de devolución de la garantía', () => {
    const baseInput = (deposit: { settled: boolean; returnActPresent?: boolean; returnVoucherPresent?: boolean }) => ({
      rentalStatus: 'COMPLETED',
      requirements: [],
      alcoholTestResult: null,
      notaryResult: null,
      biometricVerified: false,
      contractSigned: true,
      fromReservation: false,
      reservationVoucherPresent: false,
      depositRequired: true,
      deposit: { exists: true, paymentAmount: 500, voucherPresent: true, ...deposit },
      delivery: { photos: 0, videos: 0 },
      deliveryRequired: { photos: 0, videos: 0 },
      returnInfo: null,
      returnRequired: { photos: 0, videos: 0 },
      openIncidentsCount: 0,
    });
    const statusOf = (items: ReturnType<typeof buildCompletenessItems>, key: string) =>
      items.find((i) => i.key === key)?.status;

    it('antes de liquidar la garantía no se exigen (No aplica)', () => {
      const items = buildCompletenessItems(baseInput({ settled: false }));
      expect(statusOf(items, 'DEPOSIT_RETURN_ACT')).toBe('NOT_APPLICABLE');
      expect(statusOf(items, 'DEPOSIT_RETURN_VOUCHER')).toBe('NOT_APPLICABLE');
    });

    it('con la garantía liquidada y sin documentos quedan Faltantes', () => {
      const items = buildCompletenessItems(baseInput({ settled: true }));
      expect(statusOf(items, 'DEPOSIT_RETURN_ACT')).toBe('MISSING');
      expect(statusOf(items, 'DEPOSIT_RETURN_VOUCHER')).toBe('MISSING');
    });

    it('con la garantía liquidada y los documentos cargados quedan Presentes', () => {
      const items = buildCompletenessItems(baseInput({ settled: true, returnActPresent: true, returnVoucherPresent: true }));
      expect(statusOf(items, 'DEPOSIT_RETURN_ACT')).toBe('PRESENT');
      expect(statusOf(items, 'DEPOSIT_RETURN_VOUCHER')).toBe('PRESENT');
    });

    it('sin garantía (conductor de la empresa) no aparecen', () => {
      const items = buildCompletenessItems({ ...baseInput({ settled: true }), depositRequired: false, deposit: null });
      expect(items.find((i) => i.key === 'DEPOSIT_RETURN_VOUCHER')).toBeUndefined();
    });
  });
});
