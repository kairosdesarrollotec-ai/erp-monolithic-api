import { CloseFinancialHandler } from './close-financial.handler';
import { CloseFinancialCommand } from './close-financial.command';
import {
  ActiveIncidentsBlockCloseError,
  DepositReturnVoucherRequiredError,
  InvalidFinancialSettlementError,
  ReturnStateConflictError,
} from '../../domain/return-errors';
import {
  applyUpdate,
  buildCharge,
  buildDamage,
  buildDeps,
  buildRentalRecord,
  buildReturnRecord,
  buildTechnicalDamage,
  fakeTx,
} from '../../testing/return-test-fixtures';
import { ReturnEvidenceRecord, ReturnRecord } from '../ports/return-repository.port';
import { DepositReviewService } from '../services/deposit-review.service';
import type { RentalRecord } from '../../../rentals/application/ports/rental-repository.port';

describe('CloseFinancialHandler (DEV-08 / BR-DEV-001 / DR-DEV-001)', () => {
  function build(overrides: Partial<ReturnRecord> = {}, rentalDeposit = true, readings?: { deliveryLines: number | null; returnLines: number | null } | null) {
    const deps = buildDeps({ role: 'FINANZAS' });
    const base = buildReturnRecord({ status: 'SIN_DANOS', custodyHolder: 'VELOXRENT', version: 9, fuelLevelAtReturn: 'FULL', ...overrides });
    deps.returns.findById.mockResolvedValue(base);
    deps.returns.update.mockImplementation(async (input) => applyUpdate(base, input));
    deps.rentals.findById.mockResolvedValue(
      rentalDeposit ? buildRentalRecord({ status: 'RETURN_IN_PROGRESS' }) : buildRentalRecord({ status: 'RETURN_IN_PROGRESS', deposit: null }),
    );
    const handler = new CloseFinancialHandler(
      deps.access,
      deps.returns,
      deps.rentals,
      deps.settlement,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      deps.openIncidents,
      { findLines: jest.fn().mockResolvedValue(readings ?? { deliveryLines: null, returnLines: null }) } as never,
    );
    return { deps, handler };
  }

  const cmd = (refund: number, retained: number) =>
    new CloseFinancialCommand('ret-1', 'uid-1', 'comp-1', 'branch-1', 9, refund, retained, 'liquidación');

  it('sin daños: libera la garantía completa -> CIERRE_FINANCIERO, garantía RETURNED', async () => {
    const { deps, handler } = build();

    const result = await handler.execute(cmd(500, 0));

    expect(result.status).toBe('CIERRE_FINANCIERO');
    expect(result.finalSettlementAmount).toBe(0);
    expect(result.guaranteeAmount).toBe(500);
    expect(result.retainedAmount).toBe(0);
    expect(result.refundedAmount).toBe(500);
    expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
      expect.objectContaining({
        rentalId: 'rent-1',
        status: 'RETURNED',
        adjustments: [expect.objectContaining({ type: 'RELEASE', amount: 500 })],
      }),
      fakeTx,
    );
    expect(deps.outboxRepository.publish).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({ concept: 'DEPOSIT_SETTLEMENT' }) }),
      fakeTx,
    );
  });

  it('con daños evaluados: retiene parte, descuenta cargos de paralización ya imputados', async () => {
    const { deps, handler } = build({
      status: 'CON_DANOS',
      damages: [buildDamage({ estimatedAmount: 180 }), buildTechnicalDamage()],
      immobilizationCharges: [buildCharge({ totalAmount: 100 })],
    });

    const result = await handler.execute(cmd(300, 200));

    expect(result.finalSettlementAmount).toBe(200);
    expect(result.guaranteeAmount).toBe(500);
    expect(result.retainedAmount).toBe(200);
    expect(result.refundedAmount).toBe(300);
    expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'PARTIALLY_RETAINED',
        adjustments: [
          expect.objectContaining({ type: 'RELEASE', amount: 300 }),
          expect.objectContaining({ type: 'DISCOUNT', amount: 100 }),
        ],
      }),
      fakeTx,
    );
  });

  it('garantía ya retenida (p. ej. falta grave de ampliación): cierra sin mover la garantía con devolución 0', async () => {
    const { deps, handler } = build();
    const rental = buildRentalRecord({ status: 'RETURN_IN_PROGRESS' });
    deps.rentals.findById.mockResolvedValue({ ...rental, deposit: { ...rental.deposit!, status: 'RETAINED' } });

    const result = await handler.execute(cmd(0, 500));

    expect(result.status).toBe('CIERRE_FINANCIERO');
    expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
  });

  it('garantía ya liquidada: pedir devolver dinero responde DEPOSIT_ALREADY_SETTLED (409)', async () => {
    const { deps, handler } = build();
    const rental = buildRentalRecord({ status: 'RETURN_IN_PROGRESS' });
    deps.rentals.findById.mockResolvedValue({ ...rental, deposit: { ...rental.deposit!, status: 'RETAINED' } });

    await expect(handler.execute(cmd(300, 200))).rejects.toMatchObject({ code: 'DEPOSIT_ALREADY_SETTLED' });
    expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
  });

  it('INCIDENT_STILL_OPEN responde 422 (TDD §11.4), no 409', async () => {
    const { handler } = build({ status: 'CON_DANOS', damages: [] });
    const error = await handler.execute(cmd(500, 0)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ActiveIncidentsBlockCloseError);
    expect((error as ActiveIncidentsBlockCloseError).code).toBe('INCIDENT_STILL_OPEN');
    expect((error as ActiveIncidentsBlockCloseError).httpStatus).toBe(422);
  });

  it('DEV-09: una incidencia ABIERTA real del modulo Incidencias bloquea la liquidacion de la garantia', async () => {
    const { deps, handler } = build();
    deps.openIncidents.findOpenIncidentIds.mockResolvedValue(['inc-77', 'inc-78']);

    const error = await handler.execute(cmd(500, 0)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ActiveIncidentsBlockCloseError);
    expect((error as ActiveIncidentsBlockCloseError).httpStatus).toBe(422);
    expect((error as ActiveIncidentsBlockCloseError).extra).toEqual({
      openIncidents: ['INCIDENCIA_ABIERTA(inc-77)', 'INCIDENCIA_ABIERTA(inc-78)'],
    });
    expect(deps.returns.update).not.toHaveBeenCalled();
    expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
  });

  it('sin incidencias no resueltas (cerradas no cuentan) la liquidacion procede', async () => {
    const { deps, handler } = build();
    deps.openIncidents.findOpenIncidentIds.mockResolvedValue([]);
    await expect(handler.execute(cmd(500, 0))).resolves.toMatchObject({ status: 'CIERRE_FINANCIERO' });
  });

  it('A1 / O-20: una incidencia derivada a VIA_LEGAL tambien bloquea la liquidacion de la garantia si refundAmount > 0', async () => {
    const { deps, handler } = build();
    deps.openIncidents.findOpenIncidentIds.mockResolvedValue(['inc-via-legal-1']);

    const error = await handler.execute(cmd(500, 0)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ActiveIncidentsBlockCloseError);
    expect((error as ActiveIncidentsBlockCloseError).httpStatus).toBe(422);
    expect((error as ActiveIncidentsBlockCloseError).extra).toEqual({
      openIncidents: ['INCIDENCIA_ABIERTA(inc-via-legal-1)'],
    });
  });

  it('persiste la multa de combustible calculada al cerrar lo financiero (para que el expediente la muestre)', async () => {
    const { deps, handler } = build({ fuelPenaltyAmount: null });

    await handler.execute(cmd(0, 500));

    expect(deps.returns.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'CIERRE_FINANCIERO', fuelPenaltyAmount: expect.any(Number) }),
      fakeTx,
    );
  });

  it('no pisa una multa de combustible ya registrada a mano', async () => {
    const { deps, handler } = build({ fuelPenaltyAmount: 120 });

    await handler.execute(cmd(0, 500));

    const call = deps.returns.update.mock.calls.find(([input]) => input.status === 'CIERRE_FINANCIERO');
    expect(call?.[0]).not.toHaveProperty('fuelPenaltyAmount');
  });

  it('A1 / O-20: con incidencia en VIA_LEGAL o ABIERTA, la liquidación con refundAmount = 0 (garantía retenida en custodia) PROCEDE', async () => {
    const { deps, handler } = build();
    deps.openIncidents.findOpenIncidentIds.mockResolvedValue(['inc-via-legal-1']);

    const result = await handler.execute(cmd(0, 500));
    expect(result.status).toBe('CIERRE_FINANCIERO');
    expect(deps.returns.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'CIERRE_FINANCIERO', finalSettlementAmount: 500 }),
      fakeTx,
    );
    expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'RETAINED',
        adjustments: [expect.objectContaining({ type: 'FULL_RETENTION', amount: 500 })],
      }),
      fakeTx,
    );
  });

  it('DR-DEV-001: CON_DANOS sin daños evaluados (incidencia abierta) bloquea la liquidación', async () => {
    const { deps, handler } = build({ status: 'CON_DANOS', damages: [] });
    await expect(handler.execute(cmd(500, 0))).rejects.toThrow(ActiveIncidentsBlockCloseError);
    expect(deps.returns.update).not.toHaveBeenCalled();
    expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
  });

  it('DR-DEV-001: daño técnico sin monto del informe externo bloquea la liquidación', async () => {
    const { deps, handler } = build({
      status: 'CON_DANOS',
      damages: [buildTechnicalDamage({ estimatedAmount: null })],
    });
    await expect(handler.execute(cmd(500, 0))).rejects.toThrow(ActiveIncidentsBlockCloseError);
    expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
  });

  it('reembolso + retención que no igualan la garantía -> InvalidFinancialSettlementError', async () => {
    const { deps, handler } = build();
    await expect(handler.execute(cmd(400, 50))).rejects.toThrow(InvalidFinancialSettlementError);
    expect(deps.returns.update).not.toHaveBeenCalled();
  });

  it('alquiler sin garantía registrada: cierra sin ajustar garantía', async () => {
    const { deps, handler } = build({}, false);
    const result = await handler.execute(cmd(0, 0));
    expect(result.status).toBe('CIERRE_FINANCIERO');
    expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
  });

  it.each(['PROGRAMADA', 'INSPECCION', 'CIERRE_FINANCIERO', 'CERRADA'] as const)(
    'estado %s -> ReturnStateConflictError',
    async (status) => {
      const { handler } = build({ status });
      await expect(handler.execute(cmd(500, 0))).rejects.toThrow(ReturnStateConflictError);
    },
  );

  describe('DEC-ALQ-COMPANY-DRIVER-004 - alquiler con conductor de la empresa (sin garantia)', () => {
    function buildNoDeposit() {
      const built = build({}, false);
      built.deps.rentals.findById.mockResolvedValue(
        buildRentalRecord({
          status: 'RETURN_IN_PROGRESS',
          deposit: null,
          contract: { id: 'c1', rentalId: 'rent-1', templateId: null, documentRef: 'd', status: 'SIGNED', signedAt: null, depositRequired: false, createdAt: new Date() },
        }),
      );
      return built;
    }

    it('cierra el financiero con 0/0: sin liquidacion de garantia (N/A) y lo deja en auditoria y evento', async () => {
      const { deps, handler } = buildNoDeposit();

      const result = await handler.execute(cmd(0, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({ changes: expect.objectContaining({ depositApplicable: false, depositAdjusted: false }) }),
        fakeTx,
      );
    });

    it.each([[500, 0], [0, 100]])('montos > 0 (%s/%s) -> 422 RETURN_NO_DEPOSIT_TO_SETTLE', async (refund, retained) => {
      const { deps, handler } = buildNoDeposit();

      await expect(handler.execute(cmd(refund, retained))).rejects.toMatchObject({ code: 'RETURN_NO_DEPOSIT_TO_SETTLE', httpStatus: 422 });
      expect(deps.returns.update).not.toHaveBeenCalled();
    });
  });

  describe('cargo por retraso imputado en garantía (Decisión 23-oct)', () => {
    it('si hay cargo por retraso registrado, lo retenido debe cubrirlo', async () => {
      const { deps, handler } = build({ lateChargeAmount: 150 });

      // Retenido 100 no cubre 150 -> falla
      await expect(handler.execute(cmd(400, 100))).rejects.toThrow(InvalidFinancialSettlementError);
      expect(deps.returns.update).not.toHaveBeenCalled();

      // Retenido 150 cubre exactamente 150 -> éxito
      const result = await handler.execute(cmd(350, 150));
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'PARTIALLY_RETAINED',
          adjustments: [
            expect.objectContaining({ type: 'RELEASE', amount: 350 }),
            expect.objectContaining({ type: 'DISCOUNT', amount: 150 }),
          ],
        }),
        fakeTx,
      );
    });

    it('si hay cargos de paralización y retraso simultáneos, lo retenido debe cubrir ambos', async () => {
      const { deps, handler } = build({
        status: 'CON_DANOS',
        damages: [buildDamage({ estimatedAmount: 100 })],
        immobilizationCharges: [buildCharge({ totalAmount: 120 })],
        lateChargeAmount: 80,
      });

      // Total requerido: 120 + 80 = 200. Retenido 150 -> falla
      await expect(handler.execute(cmd(350, 150))).rejects.toThrow(InvalidFinancialSettlementError);

      // Retenido 250 (cubre 200 + 50 de daños) -> éxito
      const result = await handler.execute(cmd(250, 250));
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'PARTIALLY_RETAINED',
          adjustments: [
            expect.objectContaining({ type: 'RELEASE', amount: 250 }),
            expect.objectContaining({ type: 'DISCOUNT', amount: 130 }), // 250 - 120 immobilization
          ],
        }),
        fakeTx,
      );
    });

    it('DEC-DEV-FUEL-PENALTY-001: con faltante de combustible no cubierto en retención -> rechaza con 422', async () => {
      const { handler } = build(
        {
          status: 'SIN_DANOS',
          fuelLevelAtReturn: 'HALF',
          vehicleFuelPenaltyPerLine: 50,
        },
        true,
        { deliveryLines: 4, returnLines: 2 },
      );

      await expect(handler.execute(cmd(500, 0))).rejects.toThrow(
        'Lo retenido (0.00) no cubre la multa por combustible (100.00).',
      );
    });

    it('DEC-DEV-FUEL-PENALTY-001: con faltante de combustible cubierto en retención -> éxito y liquida', async () => {
      const { deps, handler } = build(
        {
          status: 'SIN_DANOS',
          fuelLevelAtReturn: 'HALF',
          vehicleFuelPenaltyPerLine: 50,
        },
        true,
        { deliveryLines: 4, returnLines: 2 },
      );

      const result = await handler.execute(cmd(400, 100));
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'PARTIALLY_RETAINED',
          adjustments: [
            expect.objectContaining({ type: 'RELEASE', amount: 400 }),
            expect.objectContaining({ type: 'DISCOUNT', amount: 100 }),
          ],
        }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          changes: expect.objectContaining({
            fuelPenaltyTotal: 100,
          }),
        }),
        fakeTx,
      );
    });

    it('decisión 28-oct #1: compara el RNC de entrega con el de devolución (líneas faltantes x precio por línea del vehículo)', async () => {
      // Entrega 16 líneas, devolución 12 -> faltan 4; precio por línea S/ 12.50 -> multa S/ 50.00.
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'FULL', vehicleFuelPenaltyPerLine: 12.5 },
        true,
        { deliveryLines: 16, returnLines: 12 },
      );
      await expect(handler.execute(cmd(500, 0))).rejects.toThrow('Lo retenido (0.00) no cubre la multa por combustible (50.00).');
    });

    it('con faltante de combustible por líneas y vehículo sin precio configurado en Flota -> lanza FUEL_PENALTY_PER_LINE_REQUIRED', async () => {
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'FULL', vehicleFuelPenaltyPerLine: null },
        true,
        { deliveryLines: 16, returnLines: 12 },
      );
      await expect(handler.execute(cmd(500, 0))).rejects.toMatchObject({
        code: 'FUEL_PENALTY_PER_LINE_REQUIRED',
        httpStatus: 422,
        message: 'Configura el precio por línea de combustible en Flota para este vehículo.',
      });
    });

    it('sin faltante de combustible por líneas (missing === 0) y vehículo sin precio -> sin error, cierra normalmente', async () => {
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'FULL', vehicleFuelPenaltyPerLine: null },
        true,
        { deliveryLines: 16, returnLines: 16 },
      );
      const result = await handler.execute(cmd(500, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('2026-12-04 (O-31): sin lecturas RNC ignora fuelLevelAtReturn (HALF) y no inventa multa ni exige precio', async () => {
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'HALF', vehicleFuelPenaltyPerLine: null },
        true,
        null,
      );
      const result = await handler.execute(cmd(500, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(result.fuelPenaltyAmount).toBe(0);
    });

    it('sin faltante por nivel (FULL) y vehículo sin precio en Flota -> sin error, cierra normalmente', async () => {
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'FULL', vehicleFuelPenaltyPerLine: null },
        true,
        null,
      );
      const result = await handler.execute(cmd(500, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('decisión 28-oct #1: si devuelve con igual o más combustible que la entrega no hay multa', async () => {
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'HALF', vehicleFuelPenaltyPerLine: 12.5 },
        true,
        { deliveryLines: 8, returnLines: 12 },
      );
      const result = await handler.execute(cmd(500, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('DEC-DEV-FUEL-PENALTY-001: combustible con ajuste manual previo -> usa el monto ajustado', async () => {
      const { handler } = build({
        status: 'SIN_DANOS',
        fuelLevelAtReturn: 'HALF',
        fuelPenaltyAmount: 75,
      });

      await expect(handler.execute(cmd(450, 50))).rejects.toThrow(
        'Lo retenido (50.00) no cubre la multa por combustible (75.00).',
      );

      const result = await handler.execute(cmd(425, 75));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('conductor de la empresa sin garantía (deposit = null): liquidación 0/0 pasa sin error', async () => {
      const { handler } = build({ status: 'SIN_DANOS', fuelLevelAtReturn: 'FULL' }, false);
      const result = await handler.execute(cmd(0, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('O-31: caso entrega 4 líneas, devolución 0 líneas, precio S/ 50 por línea -> multa S/ 200', async () => {
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'ONE_QUARTER', vehicleFuelPenaltyPerLine: 50 },
        true,
        { deliveryLines: 4, returnLines: 0 },
      );
      await expect(handler.execute(cmd(500, 0))).rejects.toThrow('Lo retenido (0.00) no cubre la multa por combustible (200.00).');

      const result = await handler.execute(cmd(300, 200));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('O-31: recepción y RNC distintos -> manda el RNC del checklist', async () => {
      // Recepción dice ONE_QUARTER (lo que antes calculaba S/ 150), pero el RNC tiene 4 de entrega y 4 de devolución -> multa 0
      const { handler } = build(
        { status: 'SIN_DANOS', fuelLevelAtReturn: 'ONE_QUARTER', vehicleFuelPenaltyPerLine: 50 },
        true,
        { deliveryLines: 4, returnLines: 4 },
      );
      const result = await handler.execute(cmd(500, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
    });

    it('2026-12-04: máximo 12, entrega 12, devolución 6, S/ 35/línea -> multa S/ 210 (6 x 35) independientemente de fuelLevelAtReturn', async () => {
      const { handler } = build(
        {
          status: 'SIN_DANOS',
          fuelLevelAtReturn: 'FULL',
          vehicleFuelPenaltyPerLine: 35,
          vehicleFuelMaxLines: 12,
        },
        true,
        { deliveryLines: 12, returnLines: 6, deliveryOdometerKm: 45000, returnOdometerKm: 45800 } as any,
      );

      await expect(handler.execute(cmd(500, 0))).rejects.toThrow(
        'Lo retenido (0.00) no cubre la multa por combustible (210.00).',
      );

      const result = await handler.execute(cmd(290, 210));
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(result.fuelPenaltyAmount).toBe(210);
      expect(result.returnFuelLines).toBe(6);
      expect(result.returnOdometerKm).toBe(45800);
    });

    it('2026-12-04 (O-31): sin lecturas RNC aunque fuelLevelAtReturn sea ONE_QUARTER y vehículo legado con null -> multa 0 (sin multa inventada)', async () => {
      const { handler } = build({
        status: 'SIN_DANOS',
        fuelLevelAtReturn: 'ONE_QUARTER',
        vehicleFuelPenaltyPerLine: null,
        vehicleFuelMaxLines: null,
      });

      const result = await handler.execute(cmd(500, 0));
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(result.fuelPenaltyAmount).toBe(0);
    });
  });
  describe('BR-DEV-GAR-004/006 - revisión previa de garantía (Duodécima tanda)', () => {
    function buildWithReview(review: { reviewed: boolean; canRelease: boolean; deductions?: Array<{ amount: number }> }) {
      const built = build();
      const compute = jest.fn().mockResolvedValue({
        response: { reviewed: review.reviewed, canRelease: review.canRelease },
        deductions: review.deductions ?? [],
      });
      const handler = new CloseFinancialHandler(
        built.deps.access,
        built.deps.returns,
        built.deps.rentals,
        built.deps.settlement,
        built.deps.transactionManager,
        built.deps.auditRepository,
        built.deps.outboxRepository,
        built.deps.openIncidents,
        { findLines: jest.fn().mockResolvedValue({ deliveryLines: null, returnLines: null }) } as never,
        { compute } as never,
      );
      return { deps: built.deps, handler, compute };
    }

    it('sin revisión previa completada -> 422 DEPOSIT_REVIEW_REQUIRED y no mueve la garantía', async () => {
      const { deps, handler } = buildWithReview({ reviewed: false, canRelease: false });

      await expect(handler.execute(cmd(500, 0))).rejects.toMatchObject({ code: 'DEPOSIT_REVIEW_REQUIRED' });
      expect(deps.returns.update).not.toHaveBeenCalled();
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('revisión completada pero con controles pendientes (canRelease = false) -> DEPOSIT_REVIEW_REQUIRED', async () => {
      const { deps, handler } = buildWithReview({ reviewed: true, canRelease: false });

      await expect(handler.execute(cmd(500, 0))).rejects.toMatchObject({ code: 'DEPOSIT_REVIEW_REQUIRED' });
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('revisión conforme sin deducciones: libera la garantía completa', async () => {
      const { deps, handler, compute } = buildWithReview({ reviewed: true, canRelease: true });

      const result = await handler.execute(cmd(500, 0));

      expect(compute).toHaveBeenCalledTimes(1);
      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'RETURNED', adjustments: [expect.objectContaining({ type: 'RELEASE', amount: 500 })] }),
        fakeTx,
      );
    });

    it('con deducciones manuales: lo retenido debe cubrirlas, si no -> InvalidFinancialSettlementError', async () => {
      const { deps, handler } = buildWithReview({ reviewed: true, canRelease: true, deductions: [{ amount: 60 }, { amount: 40 }] });

      await expect(handler.execute(cmd(450, 50))).rejects.toThrow(InvalidFinancialSettlementError);
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('con deducciones manuales cubiertas: reembolso + retenido = garantía y deja la suma de deducciones en auditoría', async () => {
      const { deps, handler } = buildWithReview({ reviewed: true, canRelease: true, deductions: [{ amount: 60 }, { amount: 40 }] });

      const result = await handler.execute(cmd(400, 100));

      expect(result.finalSettlementAmount).toBe(100);
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'PARTIALLY_RETAINED',
          adjustments: [expect.objectContaining({ type: 'RELEASE', amount: 400 }), expect.objectContaining({ type: 'DISCOUNT', amount: 100 })],
        }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({ changes: expect.objectContaining({ manualDeductionsTotal: 100, refundAmount: 400, retainedAmount: 100 }) }),
        fakeTx,
      );
    });

    it('reembolso mayor al tope (reembolso + retenido distinto a la garantía) -> rechaza aun con revisión conforme', async () => {
      const { handler } = buildWithReview({ reviewed: true, canRelease: true });
      await expect(handler.execute(cmd(600, 0))).rejects.toThrow(InvalidFinancialSettlementError);
    });

    it('garantía ya liquidada: no exige la revisión previa (no hay nada que liberar)', async () => {
      const { deps, handler, compute } = buildWithReview({ reviewed: false, canRelease: false });
      const rental = buildRentalRecord({ status: 'RETURN_IN_PROGRESS' });
      deps.rentals.findById.mockResolvedValue({ ...rental, deposit: { ...rental.deposit!, status: 'RETAINED' } });

      const result = await handler.execute(cmd(0, 500));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(compute).not.toHaveBeenCalled();
    });

    it('alquiler sin garantía requerida: no exige la revisión previa', async () => {
      const { deps, handler, compute } = buildWithReview({ reviewed: false, canRelease: false });
      deps.rentals.findById.mockResolvedValue(buildRentalRecord({ status: 'RETURN_IN_PROGRESS', deposit: null }));

      const result = await handler.execute(cmd(0, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(compute).not.toHaveBeenCalled();
    });
  });
  describe('O-2 (Paso 2B bis) - la liquidación parte de la garantía depositada (BR-DEV-GAR-001/002/008)', () => {
    const REVIEW_ANSWERS = ['FUEL', 'LATE_RETURN', 'CLEANING', 'TIRE', 'OTHER'].map((checkKey) => ({ checkKey, applies: false }));
    const evidence = (type: 'PHOTO' | 'VIDEO', n: number): ReturnEvidenceRecord => ({
      id: `ev-${type}-${n}`,
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      returnId: 'ret-1',
      type,
      zone: 'ZONA',
      objectUrl: `gs://bucket/${type}-${n}`,
      uploadedBy: 'uid-1',
      uploadedAt: new Date('2026-10-05T12:00:00.000Z'),
    });
    const completeReception: Partial<ReturnRecord> = {
      receivedAt: new Date('2026-10-05T10:00:00.000Z'),
      mileageAtReturn: 12000,
      fuelLevelAtReturn: 'FULL',
      alcoholTestResult: 'FAVORABLE',
      returnIdentityVerified: true,
      evidences: [
        ...Array.from({ length: 35 }, (_, i) => evidence('PHOTO', i)),
        ...Array.from({ length: 3 }, (_, i) => evidence('VIDEO', i)),
      ],
    };
    const payment = (amount: string, voucher: string | null = 'doc-1') => ({
      amount,
      method: 'EFECTIVO',
      operationNumber: null,
      payerName: 'Juan Perez',
      payerDocumentNumber: null,
      payerIsExternalAgent: false,
      externalAgentVerifiedBy: null,
      voucherDocumentId: voucher,
      registeredBy: 'uid-1',
    });
    const rentalWith = (deposit: Record<string, unknown>): RentalRecord => {
      const base = buildRentalRecord({ status: 'RETURN_IN_PROGRESS' });
      return { ...base, deposit: { ...base.deposit!, ...deposit } } as RentalRecord;
    };

    /** Handler con la revisión previa REAL (DepositReviewService) sobre los mismos puertos simulados. */
    function buildWithRealReview(rental: RentalRecord, options: { overrides?: Partial<ReturnRecord>; reviewed?: boolean; deductions?: number[] } = {}) {
      const built = build({ ...completeReception, ...(options.overrides ?? {}) });
      built.deps.rentals.findById.mockResolvedValue(rental);
      const db = {
        depositReview: {
          findUnique: jest.fn().mockResolvedValue(
            options.reviewed === false ? null : { reviewed: true, reviewedAt: new Date(), reviewedBy: 'uid-9', reviewerName: 'Finanzas', manualAnswers: REVIEW_ANSWERS },
          ),
        },
        depositManualDeduction: {
          findMany: jest.fn().mockResolvedValue(
            (options.deductions ?? []).map((amount, i) => ({
              id: `d${i}`,
              returnId: 'ret-1',
              type: 'LIMPIEZA',
              amount,
              reason: 'motivo',
              registeredAt: new Date(),
              registeredBy: 'uid-1',
            })),
          ),
        },
      };
      built.deps.transactionManager.run.mockImplementation(((work: (t: unknown) => Promise<unknown>) => work(db)) as never);
      const review = new DepositReviewService(db as never, built.deps.returns, built.deps.rentals, built.deps.openIncidents);
      const handler = new CloseFinancialHandler(
        built.deps.access,
        built.deps.returns,
        built.deps.rentals,
        built.deps.settlement,
        built.deps.transactionManager,
        built.deps.auditRepository,
        built.deps.outboxRepository,
        built.deps.openIncidents,
        { findLines: jest.fn().mockResolvedValue({ deliveryLines: null, returnLines: null }) } as never,
        review,
      );
      return { deps: built.deps, handler };
    }

    it('(c) cobro registrado: reembolso + retenido = garantía depositada y se liquida', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ payment: payment('500.00') }));

      const result = await handler.execute(cmd(500, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'RETURNED', adjustments: [expect.objectContaining({ type: 'RELEASE', amount: 500 })] }),
        expect.anything(),
      );
    });

    it('(c) reembolso + retenido distinto a lo depositado se rechaza (nunca devuelve más de lo depositado)', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ payment: payment('500.00') }));

      await expect(handler.execute(cmd(600, 0))).rejects.toThrow(InvalidFinancialSettlementError);
      await expect(handler.execute(cmd(450, 100))).rejects.toThrow(InvalidFinancialSettlementError);
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
      expect(deps.returns.update).not.toHaveBeenCalled();
    });

    it('(a) reserva parcial con cobro de la diferencia: la base es crédito + pago, no el monto pactado', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ originalAmount: '500.00', reservationCreditAmount: '200.00', payment: payment('250.00') }));

      await expect(handler.execute(cmd(500, 0))).rejects.toThrow(InvalidFinancialSettlementError);
      const result = await handler.execute(cmd(450, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({ adjustments: [expect.objectContaining({ type: 'RELEASE', amount: 450 })] }),
        expect.anything(),
      );
    });

    it('(a) reserva parcial sin cobro de la diferencia: base = crédito de reserva (200), tope de reembolso 200', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ originalAmount: '500.00', reservationCreditAmount: '200.00', payment: null }));

      await expect(handler.execute(cmd(500, 0))).rejects.toThrow(InvalidFinancialSettlementError);
      const result = await handler.execute(cmd(200, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({ adjustments: [expect.objectContaining({ type: 'RELEASE', amount: 200 })] }),
        expect.anything(),
      );
    });

    it('(b) alquiler directo sin cobro registrado: NO se liquida contra el monto pactado (DEPOSIT_REVIEW_REQUIRED)', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ originalAmount: '500.00', reservationCreditAmount: '0.00', payment: null }));

      await expect(handler.execute(cmd(500, 0))).rejects.toMatchObject({ code: 'DEPOSIT_REVIEW_REQUIRED', httpStatus: 422 });
      expect(deps.returns.update).not.toHaveBeenCalled();
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('(b) cobro sin comprobante (voucher) tampoco habilita la liquidación', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ payment: payment('500.00', null) }));

      await expect(handler.execute(cmd(500, 0))).rejects.toMatchObject({ code: 'DEPOSIT_REVIEW_REQUIRED' });
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('sin revisión previa registrada no se liquida aunque la garantía esté cobrada', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ payment: payment('500.00') }), { reviewed: false });

      await expect(handler.execute(cmd(500, 0))).rejects.toMatchObject({ code: 'DEPOSIT_REVIEW_REQUIRED' });
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('con descuentos manuales: lo retenido debe cubrirlos y reembolso + retenido = depositado', async () => {
      const { deps, handler } = buildWithRealReview(rentalWith({ payment: payment('500.00') }), { deductions: [60, 40] });

      await expect(handler.execute(cmd(450, 50))).rejects.toThrow(InvalidFinancialSettlementError);
      const result = await handler.execute(cmd(400, 100));

      expect(result.finalSettlementAmount).toBe(100);
      expect(deps.settlement.settleDeposit).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'PARTIALLY_RETAINED' }),
        expect.anything(),
      );
    });
  });

  describe('voucher de devolución de la garantía (bandera DEPOSIT_RETURN_VOUCHER_REQUIRED)', () => {
    const original = process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
    afterEach(() => {
      if (original === undefined) delete process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
      else process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = original;
    });

    function buildWithDocuments(documentTypes: string[], rentalDeposit = true) {
      const built = build({}, rentalDeposit);
      const list = jest.fn().mockResolvedValue(documentTypes.map((documentType, i) => ({ id: `doc-${i}`, documentType })));
      const handler = new CloseFinancialHandler(
        built.deps.access,
        built.deps.returns,
        built.deps.rentals,
        built.deps.settlement,
        built.deps.transactionManager,
        built.deps.auditRepository,
        built.deps.outboxRepository,
        built.deps.openIncidents,
        { findLines: jest.fn().mockResolvedValue({ deliveryLines: null, returnLines: null }) } as never,
        undefined,
        { list } as never,
      );
      return { deps: built.deps, handler, list };
    }

    it('con la bandera apagada liquida sin voucher de devolución (comportamiento anterior)', async () => {
      delete process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
      const { deps, handler, list } = buildWithDocuments([]);

      const result = await handler.execute(cmd(500, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(list).not.toHaveBeenCalled();
      expect(deps.settlement.settleDeposit).toHaveBeenCalled();
    });

    it('con la bandera encendida y sin voucher firmado responde 422 y no mueve la garantía', async () => {
      process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = 'true';
      const { deps, handler } = buildWithDocuments(['PAYMENT_VOUCHER', 'DEPOSIT_RETURN_ACT']);

      await expect(handler.execute(cmd(500, 0))).rejects.toBeInstanceOf(DepositReturnVoucherRequiredError);
      expect(deps.settlement.settleDeposit).not.toHaveBeenCalled();
    });

    it('con la bandera encendida y el voucher cargado liquida con normalidad', async () => {
      process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = 'true';
      const { deps, handler } = buildWithDocuments(['DEPOSIT_RETURN_VOUCHER']);

      const result = await handler.execute(cmd(500, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(deps.settlement.settleDeposit).toHaveBeenCalled();
    });

    it('con la bandera encendida pero sin garantía en el alquiler no exige el voucher', async () => {
      process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = 'true';
      const { handler, list } = buildWithDocuments([], false);

      const result = await handler.execute(cmd(0, 0));

      expect(result.status).toBe('CIERRE_FINANCIERO');
      expect(list).not.toHaveBeenCalled();
    });
  });
});
