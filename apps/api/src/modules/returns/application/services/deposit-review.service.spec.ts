import { ReturnNotFoundError } from '../../domain/return-errors';
import {
  buildCharge,
  buildDamage,
  buildDeps,
  buildRentalRecord,
  buildReturnRecord,
  FIXED_NOW,
  TEST_SCOPE,
} from '../../testing/return-test-fixtures';
import type { ReturnEvidenceRecord, ReturnRecord } from '../ports/return-repository.port';
import type { RentalRecord } from '../../../rentals/application/ports/rental-repository.port';
import { DepositReviewService } from './deposit-review.service';

const evidence = (type: 'PHOTO' | 'VIDEO', n: number, zone = 'ZONA'): ReturnEvidenceRecord => ({
  id: `ev-${type}-${zone}-${n}`,
  organizationId: 'org-1',
  operatingCompanyId: 'comp-1',
  returnId: 'ret-1',
  type,
  zone,
  objectUrl: `gs://bucket/${type}-${zone}-${n}`,
  uploadedBy: 'uid-1',
  uploadedAt: FIXED_NOW,
});
const evidences = (photos: number, videos: number, alcoholPhotos = 0): ReturnEvidenceRecord[] => [
  ...Array.from({ length: photos }, (_, i) => evidence('PHOTO', i)),
  ...Array.from({ length: videos }, (_, i) => evidence('VIDEO', i)),
  ...Array.from({ length: alcoholPhotos }, (_, i) => evidence('PHOTO', i, 'ALCOHOL_TEST')),
];

function depositOf(over: Record<string, unknown> = {}): NonNullable<RentalRecord['deposit']> {
  return {
    id: 'dep-1',
    rentalId: 'rent-1',
    originalAmount: '500.00',
    currency: 'PEN',
    status: 'HELD',
    reservationCreditAmount: '0.00',
    createdAt: new Date('2026-10-01T09:00:00.000Z'),
    payment: {
      amount: '500.00',
      method: 'EFECTIVO',
      operationNumber: null,
      payerName: 'Juan Perez',
      payerDocumentNumber: null,
      payerIsExternalAgent: false,
      externalAgentVerifiedBy: null,
      voucherDocumentId: 'doc-1',
      registeredBy: 'uid-1',
    },
    ...over,
  } as NonNullable<RentalRecord['deposit']>;
}

/** Devolución con recepción completa y evidencia suficiente: todos los puntos automáticos conformes. */
const completeReturn = (over: Partial<ReturnRecord> = {}): ReturnRecord =>
  buildReturnRecord({
    status: 'SIN_DANOS',
    receivedAt: new Date(FIXED_NOW.getTime() - 4 * 3_600_000),
    mileageAtReturn: 12000,
    fuelLevelAtReturn: 'FULL',
    alcoholTestResult: 'FAVORABLE',
    returnIdentityVerified: true,
    evidences: evidences(35, 3),
    ...over,
  });

describe('DepositReviewService (BR-DEV-GAR-001..008)', () => {
  function build(options: { ret?: ReturnRecord | null; rental?: RentalRecord | null; review?: unknown; deductions?: unknown[]; fuel?: unknown } = {}) {
    const deps = buildDeps({ role: 'GERENCIA' });
    deps.returns.findById.mockResolvedValue(options.ret === undefined ? completeReturn() : options.ret);
    deps.rentals.findById.mockResolvedValue(options.rental === undefined ? buildRentalRecord({ deposit: depositOf() }) : options.rental);
    const db = {
      depositReview: { findUnique: jest.fn().mockResolvedValue(options.review ?? null) },
      depositManualDeduction: { findMany: jest.fn().mockResolvedValue(options.deductions ?? []) },
    };
    const fuelReadings = { findLines: jest.fn().mockResolvedValue(options.fuel ?? { deliveryLines: null, returnLines: null }) };
    const service = new DepositReviewService(db as never, deps.returns, deps.rentals, deps.openIncidents, fuelReadings as never);
    const compute = (extra: { tx?: unknown } = {}) =>
      service.compute({ returnId: 'ret-1', scope: TEST_SCOPE, now: FIXED_NOW, ...(extra as object) });
    return { deps, db, fuelReadings, service, compute };
  }

  const answers = (applies: Partial<Record<string, boolean>> = {}) =>
    ['FUEL', 'LATE_RETURN', 'CLEANING', 'TIRE', 'OTHER'].map((checkKey) => ({ checkKey, applies: applies[checkKey] ?? false }));
  const deduction = (type: string, amount: number) => ({
    id: `d-${type}`,
    returnId: 'ret-1',
    type,
    amount,
    reason: 'motivo',
    registeredAt: FIXED_NOW,
    registeredBy: 'uid-1',
  });

  describe('aislamiento por empresa/sede', () => {
    it('devolución de otra empresa/sede (el repositorio no la devuelve para el alcance) -> ReturnNotFoundError y no consulta nada más', async () => {
      const { deps, db, compute } = build({ ret: null });

      await expect(compute()).rejects.toBeInstanceOf(ReturnNotFoundError);
      expect(deps.returns.findById).toHaveBeenCalledWith('ret-1', TEST_SCOPE, undefined);
      expect(deps.rentals.findById).not.toHaveBeenCalled();
      expect(db.depositReview.findUnique).not.toHaveBeenCalled();
    });

    it('todas las lecturas llevan el alcance empresa/sede: alquiler, deducciones (filtro por empresa) e incidencias', async () => {
      const { deps, db, compute } = build();

      await compute();

      expect(deps.rentals.findById).toHaveBeenCalledWith('rent-1', TEST_SCOPE, undefined);
      expect(db.depositManualDeduction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { returnId: 'ret-1', operatingCompanyId: 'comp-1' } }),
      );
      expect(deps.openIncidents.findOpenIncidentIds).toHaveBeenCalledWith(
        expect.objectContaining({ rentalId: 'rent-1', returnId: 'ret-1', scope: TEST_SCOPE, statuses: ['ABIERTA', 'VIA_LEGAL'] }),
        undefined,
      );
    });

    it('con transacción usa el cliente transaccional, no el global', async () => {
      const { deps, db } = build();
      const txDb = {
        depositReview: { findUnique: jest.fn().mockResolvedValue(null) },
        depositManualDeduction: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new DepositReviewService(db as never, deps.returns, deps.rentals, deps.openIncidents);

      await service.compute({ returnId: 'ret-1', scope: TEST_SCOPE, now: FIXED_NOW, tx: txDb as never });

      expect(txDb.depositReview.findUnique).toHaveBeenCalled();
      expect(db.depositReview.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('montos de garantía (BR-DEV-GAR-001/002/008)', () => {
    it('cobro y comprobante registrados: depositado = pago, sin faltante, recibos conformes', async () => {
      const { compute } = build();
      const { response, depositedAmount } = await compute();

      expect(depositedAmount).toBe(500);
      expect(response).toMatchObject({ contractDepositAmount: 500, depositedAmount: 500, depositShortfall: 0, suggestedRefundAmount: 500 });
      expect(response.automaticChecks.receiptsValidated).toBe(true);
    });

    it('pago menor al pactado: faltante positivo y el reembolso nunca supera lo depositado', async () => {
      const { compute } = build({
        rental: buildRentalRecord({ deposit: depositOf({ payment: { ...depositOf().payment, amount: '300.00' } }) }),
      });
      const { response } = await compute();

      expect(response).toMatchObject({ contractDepositAmount: 500, depositedAmount: 300, depositShortfall: 200, suggestedRefundAmount: 300 });
    });

    it('alquiler directo sin cobro registrado: depositado 0, recibos NO conformes con nota', async () => {
      const { compute } = build({ rental: buildRentalRecord({ deposit: depositOf({ payment: null }) }) });
      const { response } = await compute();

      expect(response.depositedAmount).toBe(0);
      expect(response.depositShortfall).toBe(500);
      expect(response.automaticChecks.receiptsValidated).toBe(false);
      expect(response.automaticChecks.details?.receiptsNotes).toMatch(/cobro y comprobante/);
    });

    it('reserva parcial sin cobro de la diferencia: depositado = crédito de reserva y cuenta como respaldo', async () => {
      const { compute } = build({
        rental: buildRentalRecord({ deposit: depositOf({ payment: null, reservationCreditAmount: '200.00' }) }),
      });
      const { response } = await compute();

      expect(response.depositedAmount).toBe(200);
      expect(response.depositShortfall).toBe(300);
      expect(response.automaticChecks.receiptsValidated).toBe(true);
    });

    it('sin comprobante (voucher) ni crédito de reserva: recibos no conformes aunque haya monto', async () => {
      const { compute } = build({
        rental: buildRentalRecord({ deposit: depositOf({ payment: { ...depositOf().payment, voucherDocumentId: null } }) }),
      });
      const { response } = await compute();

      expect(response.depositedAmount).toBe(500);
      expect(response.automaticChecks.receiptsValidated).toBe(false);
    });

    it('conductor de la empresa (sin garantía): depositRequired=false, recibos "no aplica" y montos en 0', async () => {
      const rental = buildRentalRecord({
        deposit: null,
        contract: { id: 'c1', rentalId: 'rent-1', templateId: null, documentRef: 'd', status: 'SIGNED', signedAt: null, depositRequired: false, createdAt: new Date() },
      });
      const { compute } = build({ rental });
      const { response, depositRequired } = await compute();

      expect(depositRequired).toBe(false);
      expect(response).toMatchObject({ depositRequired: false, contractDepositAmount: 0, depositedAmount: 0, depositShortfall: 0 });
      expect(response.automaticChecks.receiptsValidated).toBe(true);
      expect(response.automaticChecks.details?.receiptsNotes).toMatch(/No aplica/);
    });

    it('alquiler inexistente: no inventa garantía (depositado 0, recibos no conformes)', async () => {
      const { compute } = build({ rental: null });
      const { response } = await compute();

      expect(response.depositedAmount).toBe(0);
      expect(response.automaticChecks.receiptsValidated).toBe(false);
    });
  });

  describe('puntos automáticos (BR-DEV-GAR-003)', () => {
    it('todo conforme: recepción, evidencia, incidencias y daños', async () => {
      const { response } = await build().compute();
      expect(response.automaticChecks).toMatchObject({
        receptionComplete: true,
        receiptsValidated: true,
        evidenceComplete: true,
        noOpenIncidents: true,
        damagesResolved: true,
        allPassed: true,
      });
    });

    it.each([
      ['sin recepción', { receivedAt: null }],
      ['sin alcoholímetro', { alcoholTestResult: null }],
      ['sin identidad verificada', { returnIdentityVerified: false }],
    ] as Array<[string, Partial<ReturnRecord>]>)('recepción incompleta (%s)', async (_label, over) => {
      const { response } = await build({ ret: completeReturn(over) }).compute();
      expect(response.automaticChecks.receptionComplete).toBe(false);
      expect(response.automaticChecks.allPassed).toBe(false);
      expect(response.automaticChecks.details?.receptionNotes).toMatch(/Falta/);
    });

    it('2026-12-04 (O-31): recepción sin mileageAtReturn ni fuelLevelAtReturn sigue siendo completa', async () => {
      const { response } = await build({
        ret: completeReturn({ mileageAtReturn: null, fuelLevelAtReturn: null }),
      }).compute();
      expect(response.automaticChecks.receptionComplete).toBe(true);
      expect(response.automaticChecks.allPassed).toBe(true);
    });

    it('evidencia: 34 fotos + la foto del alcoholímetro no completa las 35 (la del alcoholímetro no cuenta)', async () => {
      const { response } = await build({ ret: completeReturn({ evidences: evidences(34, 3, 1) }) }).compute();
      expect(response.automaticChecks.evidenceComplete).toBe(false);
      expect(response.automaticChecks.details?.evidenceNotes).toBe('Evidencia incompleta: 34 de 35 fotos, 3 de 3 videos.');
    });

    it('evidencia: faltan videos', async () => {
      const { response } = await build({ ret: completeReturn({ evidences: evidences(35, 2) }) }).compute();
      expect(response.automaticChecks.evidenceComplete).toBe(false);
      expect(response.automaticChecks.details?.evidenceNotes).toContain('2 de 3 videos');
    });

    it('evidencia: sin evidencias (campo ausente) cuenta como incompleta', async () => {
      const { deps, compute } = build({ ret: completeReturn({ evidences: undefined }) });
      deps.returns.listEvidences.mockResolvedValue([]);
      const { response } = await compute();
      expect(response.automaticChecks.evidenceComplete).toBe(false);
    });

    it('evidencia: si findById no trae evidencias, las carga con listEvidences (35 fotos y 3 videos = completa)', async () => {
      const { deps, compute } = build({ ret: completeReturn({ evidences: undefined }) });
      deps.returns.listEvidences.mockResolvedValue(evidences(35, 3));
      const { response } = await compute();
      expect(deps.returns.listEvidences).toHaveBeenCalledWith('ret-1', TEST_SCOPE);
      expect(response.automaticChecks.evidenceComplete).toBe(true);
    });

    it('incidencia ABIERTA o en VIA_LEGAL del alquiler: noOpenIncidents = false y la nota las lista', async () => {
      const { deps, compute } = build();
      deps.openIncidents.findOpenIncidentIds.mockResolvedValue(['inc-1', 'inc-2']);

      const { response } = await compute();

      expect(response.automaticChecks.noOpenIncidents).toBe(false);
      expect(response.automaticChecks.details?.incidentsNotes).toBe('Incidencias abiertas: INCIDENCIA_ABIERTA(inc-1), INCIDENCIA_ABIERTA(inc-2).');
    });

    it('CON_DANOS sin daños evaluados y daño técnico sin monto: damagesResolved = false con nota', async () => {
      const sinEvaluar = await build({ ret: completeReturn({ status: 'CON_DANOS', damages: [] }) }).compute();
      expect(sinEvaluar.response.automaticChecks.damagesResolved).toBe(false);
      expect(sinEvaluar.response.automaticChecks.details?.damagesNotes).toContain('DANOS_SIN_EVALUAR');

      const tecnico = await build({
        ret: completeReturn({ status: 'CON_DANOS', damages: [buildDamage({ origin: 'TECHNICAL', estimatedAmount: null })] }),
      }).compute();
      expect(tecnico.response.automaticChecks.damagesResolved).toBe(false);
      expect(tecnico.response.automaticChecks.details?.damagesNotes).toContain('DANO_TECNICO_SIN_MONTO_DE_INFORME(1)');
    });

    it('CON_DANOS con daños valorados: damagesResolved = true', async () => {
      const { response } = await build({ ret: completeReturn({ status: 'CON_DANOS', damages: [buildDamage({ estimatedAmount: 150 })] }) }).compute();
      expect(response.automaticChecks.damagesResolved).toBe(true);
    });
  });

  describe('deducciones y combustible', () => {
    it('suma combustible manual + retraso + paralización + deducciones manuales y calcula el reembolso sugerido', async () => {
      const ret = completeReturn({
        fuelPenaltyAmount: 50,
        lateChargeAmount: 30,
        immobilizationCharges: [buildCharge({ totalAmount: 20 })],
      });
      const { fuelReadings, compute } = build({ ret, deductions: [deduction('LIMPIEZA', 40), deduction('LLANTA', 60)] });

      const { response, deductions } = await compute();

      expect(fuelReadings.findLines).not.toHaveBeenCalled();
      expect(deductions).toHaveLength(2);
      expect(response.manualDeductions[0]).toMatchObject({ type: 'LIMPIEZA', amount: 40, registeredAt: FIXED_NOW.toISOString() });
      expect(response.totalDeductionsAmount).toBe(200);
      expect(response.suggestedRefundAmount).toBe(300);
      expect(response.fuelPenaltyAmount).toBe(50);
      expect(response.manualLateChargeAmount).toBe(30);
    });

    it('deducciones mayores a la garantía: el reembolso sugerido no baja de 0', async () => {
      const { compute } = build({ deductions: [deduction('OTROS', 700)] });
      const { response } = await compute();
      expect(response.suggestedRefundAmount).toBe(0);
    });

    it('sin multa manual: combustible por líneas del RNC (4 → 2 líneas x S/ 50 = 100)', async () => {
      const ret = completeReturn({ fuelLevelAtReturn: 'HALF', vehicleFuelPenaltyPerLine: 50 });
      const { fuelReadings, compute } = build({ ret, fuel: { deliveryLines: 4, returnLines: 2 } });

      const { response } = await compute();

      expect(fuelReadings.findLines).toHaveBeenCalledWith(expect.objectContaining({ vehicleId: 'veh-1', returnId: 'ret-1', scope: TEST_SCOPE }), undefined);
      expect(response.fuelPenaltyAmount).toBe(100);
      expect(response.totalDeductionsAmount).toBe(100);
    });

    it('si falla la lectura del RNC no rompe la revisión: combustible null', async () => {
      const { fuelReadings, compute } = build();
      fuelReadings.findLines.mockRejectedValue(new Error('rnc'));

      const { response } = await compute();

      expect(response.fuelPenaltyAmount).toBeNull();
    });

    it('2026-12-04 (O-31): sin lecturas del RNC (aunque fuelLevelAtReturn sea FULL o HALF): combustible null', async () => {
      const retFull = completeReturn({ fuelLevelAtReturn: 'FULL', vehicleFuelPenaltyPerLine: null });
      const { response: resFull } = await build({ ret: retFull }).compute();
      expect(resFull.fuelPenaltyAmount).toBeNull();

      const retHalf = completeReturn({ fuelLevelAtReturn: 'HALF', vehicleFuelPenaltyPerLine: 50 });
      const { response: resHalf } = await build({ ret: retHalf }).compute();
      expect(resHalf.fuelPenaltyAmount).toBeNull();
    });

    it('nivel HALF sin precio por línea en Flota: combustible null (no se inventa una tarifa)', async () => {
      const ret = completeReturn({ fuelLevelAtReturn: 'HALF', vehicleFuelPenaltyPerLine: null });
      const { response } = await build({ ret }).compute();
      expect(response.fuelPenaltyAmount).toBeNull();
    });

    it('sin nivel de combustible ni lecturas: combustible null', async () => {
      const ret = completeReturn({ fuelLevelAtReturn: null });
      const { response } = await build({ ret }).compute();
      expect(response.fuelPenaltyAmount).toBeNull();
    });

    it('el monto de cada punto manual: limpieza/llanta/otros sale de las deducciones del tipo; el resto null', async () => {
      const { response } = await build({ deductions: [deduction('LIMPIEZA', 40), deduction('LIMPIEZA', 10)] }).compute();
      const byKey = Object.fromEntries(response.manualChecks.map((c) => [c.checkKey, c.amount]));
      expect(byKey).toMatchObject({ CLEANING: 50, TIRE: null, OTHER: null });
    });
  });

  describe('revisión y liberación (BR-DEV-GAR-004)', () => {
    const reviewRow = (over: Record<string, unknown> = {}) => ({
      reviewed: true,
      reviewedAt: FIXED_NOW,
      reviewedBy: 'uid-9',
      reviewerName: 'Finanzas',
      manualAnswers: answers(),
      ...over,
    });

    it('sin revisión registrada: pendiente, canRelease false y los 5 puntos manuales en PENDING', async () => {
      const { response } = await build().compute();
      expect(response).toMatchObject({ reviewed: false, canRelease: false, reviewedAt: null, reviewedBy: null, reviewerName: null });
      expect(response.manualChecks.map((c) => c.status)).toEqual(['PENDING', 'PENDING', 'PENDING', 'PENDING', 'PENDING']);
    });

    it('revisión completada con todo conforme: canRelease true y devuelve quién y cuándo', async () => {
      const { response } = await build({ review: reviewRow() }).compute();
      expect(response).toMatchObject({ reviewed: true, canRelease: true, reviewedBy: 'uid-9', reviewerName: 'Finanzas', reviewedAt: FIXED_NOW.toISOString() });
      expect(response.manualChecks.every((c) => c.status === 'NOT_APPLIES')).toBe(true);
    });

    it('canRelease se calcula en vivo: si un punto automático deja de cumplirse, vuelve a false', async () => {
      const { deps, compute } = build({ review: reviewRow() });
      deps.openIncidents.findOpenIncidentIds.mockResolvedValue(['inc-9']);
      const { response } = await compute();
      expect(response.reviewed).toBe(true);
      expect(response.canRelease).toBe(false);
    });

    it('respuestas manuales incompletas en la revisión guardada: canRelease false', async () => {
      const { response } = await build({ review: reviewRow({ manualAnswers: answers().slice(0, 3) }) }).compute();
      expect(response.canRelease).toBe(false);
      expect(response.manualChecks.map((c) => c.status)).toEqual(['NOT_APPLIES', 'NOT_APPLIES', 'NOT_APPLIES', 'PENDING', 'PENDING']);
    });

    it('"Aplica" en limpieza sin deducción registrada: canRelease false; con la deducción: true', async () => {
      const review = reviewRow({ manualAnswers: answers({ CLEANING: true }) });
      expect((await build({ review }).compute()).response.canRelease).toBe(false);
      expect((await build({ review, deductions: [deduction('LIMPIEZA', 40)] }).compute()).response.canRelease).toBe(true);
    });

    it('manual_answers con basura (JSON inválido) se descarta y la revisión queda sin respuestas', async () => {
      const { response, answers: parsed } = await build({ review: reviewRow({ manualAnswers: 'no-es-un-arreglo' }) }).compute();
      expect(parsed).toEqual([]);
      expect(response.canRelease).toBe(false);
    });
  });

  describe('plazo de 24 h (BR-DEV-GAR-007)', () => {
    it('recibida hace 4 h: faltan 20 h y el vencimiento es recepción + 24 h', async () => {
      const receivedAt = new Date(FIXED_NOW.getTime() - 4 * 3_600_000);
      const { response } = await build({ ret: completeReturn({ receivedAt }) }).compute();
      expect(response.remainingHours).toBe(20);
      expect(response.deadlineAt).toBe(new Date(receivedAt.getTime() + 24 * 3_600_000).toISOString());
    });

    it('plazo vencido: 0 h restantes (piso en 0)', async () => {
      const { response } = await build({ ret: completeReturn({ receivedAt: new Date(FIXED_NOW.getTime() - 30 * 3_600_000) }) }).compute();
      expect(response.remainingHours).toBe(0);
    });

    it('sin recepción: plazo y vencimiento null', async () => {
      const { response } = await build({ ret: completeReturn({ receivedAt: null }) }).compute();
      expect(response.remainingHours).toBeNull();
      expect(response.deadlineAt).toBeNull();
    });

    it('expone la versión del expediente para If-Match', async () => {
      const { response } = await build({ ret: completeReturn({ version: 7 }) }).compute();
      expect(response.version).toBe(7);
    });
  });
});
