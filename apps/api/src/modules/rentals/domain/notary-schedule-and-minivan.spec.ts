import { NotarySchedule, formatSlotInTimezone } from './notary-schedule';
import { evaluateNotaryMatrix, NOTARY_POLICY_VERSION } from '../application/policies/notary-matrix-policy';
import { depositMultiplierFor, requiredGuarantee } from './guarantee-requirement';
import { ApproveNotaryExceptionHandler } from '../application/commands/approve-notary-exception.handler';
import { ApproveNotaryExceptionCommand } from '../application/commands/approve-notary-exception.command';
import { FormalizeContractHandler } from '../application/commands/formalize-contract.handler';
import { FormalizeContractCommand } from '../application/commands/formalize-contract.command';
import { DoubleDepositApprovalRequiredError, GuaranteeBelowRequiredError } from './rental-errors';
import { CreateVehicleHandler } from '../../fleet/application/commands/create-vehicle.handler';
import { CreateVehicleCommand } from '../../fleet/application/commands/create-vehicle.command';
import { VEHICLE_CATEGORY_CATALOG, VEHICLE_CATEGORY_LABELS } from '../../fleet/domain/vehicle-categories';

/** Convierte una fecha/hora en America/Lima (UTC-5 fijo) a Date UTC. */
function limaDate(isoLocal: string): Date {
  return new Date(`${isoLocal}-05:00`);
}

describe('Bloque F5: Horario de Notaría Carmen Vilchez, feriados 2026-2027 y matriz notarial v3', () => {
  const schedule = NotarySchedule.createDefault();

  describe('Bordes exactos de horario (America/Lima, [inicio, fin))', () => {
    // Lunes 2026-12-14 (día hábil)
    it.each([
      ['2026-12-14T08:29:00', false, 'lunes 14/12/2026 08:30'],
      ['2026-12-14T08:30:00', true, null],
      ['2026-12-14T12:59:00', true, null],
      ['2026-12-14T13:00:00', false, 'lunes 14/12/2026 15:00'],
      ['2026-12-14T14:59:00', false, 'lunes 14/12/2026 15:00'],
      ['2026-12-14T15:00:00', true, null],
      ['2026-12-14T18:59:00', true, null],
      ['2026-12-14T19:00:00', false, 'martes 15/12/2026 08:30'],
      // Sábado 2026-12-19
      ['2026-12-19T08:59:00', false, 'sábado 19/12/2026 09:00'],
      ['2026-12-19T09:00:00', true, null],
      ['2026-12-19T12:59:00', true, null],
      ['2026-12-19T13:00:00', false, 'lunes 21/12/2026 08:30'],
      // Domingo 2026-12-20
      ['2026-12-20T10:30:00', false, 'lunes 21/12/2026 08:30'],
      // Feriado Navidad: viernes 2026-12-25 -> sábado 2026-12-26 09:00
      ['2026-12-25T10:00:00', false, 'sábado 26/12/2026 09:00'],
      // Feriado Año Nuevo: viernes 2027-01-01 -> sábado 2027-01-02 09:00
      ['2027-01-01T10:00:00', false, 'sábado 02/01/2027 09:00'],
    ])('Lima %s -> isOpen=%s, nextSlot=%s', (localIso, expectedOpen, expectedNextLabel) => {
      const dt = limaDate(localIso);
      expect(schedule.isOpen(dt)).toBe(expectedOpen);
      const ev = schedule.evaluate(dt);
      expect(ev.isOpen).toBe(expectedOpen);
      if (expectedOpen) {
        expect(ev.reasonCode).toBe('OPEN');
        expect(ev.nextAvailableSlot).toBeNull();
      } else {
        expect(ev.reasonCode).toBe('HORARIO_NOTARIA_NO_COINCIDE');
        expect(ev.nextAvailableSlot).not.toBeNull();
        expect(formatSlotInTimezone(ev.nextAvailableSlot!, 'America/Lima')).toBe(expectedNextLabel);
      }
    });
  });

  describe('Matriz notarial v3 completa', () => {
    it('vehículo prohibido (Hilux) dentro y fuera de horario -> MANDATORY x1, nunca DOUBLE_DEPOSIT', () => {
      const openRes = evaluateNotaryMatrix({
        vehicleModel: 'Toyota Hilux',
        previousRentalsCount: 0,
        biometricVerified: true,
        thirdPathEligible: false,
        identityMode: 'NOTARY',
        notaryOpen: true,
      });
      expect(openRes.result).toBe('MANDATORY');
      expect(openRes.requiresApproval).toBe(false);
      expect(depositMultiplierFor(openRes.result)).toBe(1);

      const closedRes = evaluateNotaryMatrix({
        vehicleModel: 'Toyota Hilux',
        previousRentalsCount: 0,
        biometricVerified: true,
        thirdPathEligible: false,
        identityMode: 'NOTARY',
        notaryOpen: false,
        notaryClosedReason: 'Domingo (la notaría no atiende)',
        nextAvailableSlotLabel: 'lunes 21/12/2026 08:30',
      });
      expect(closedRes.result).toBe('MANDATORY');
      expect(closedRes.requiresApproval).toBe(false);
      expect(closedRes.scheduleReasonCode).toBe('HORARIO_NOTARIA_NO_COINCIDE');
      expect(closedRes.reason).toContain('lunes 21/12/2026 08:30');
      expect(depositMultiplierFor(closedRes.result)).toBe(1);
    });

    it('cliente nuevo + vehículo no prohibido DENTRO de horario -> NOTARY_STANDARD (ya NO es DOUBLE_DEPOSIT)', () => {
      const res = evaluateNotaryMatrix({
        vehicleModel: 'Suzuki Swift',
        previousRentalsCount: 0,
        biometricVerified: true,
        thirdPathEligible: false,
        identityMode: 'NOTARY',
        notaryOpen: true,
      });
      expect(res.result).toBe('NOTARY_STANDARD');
      expect(res.requiresApproval).toBe(false);
      expect(depositMultiplierFor(res.result)).toBe(1);
    });

    it('cliente antiguo + vehículo no de menor costo DENTRO de horario -> NOTARY_STANDARD', () => {
      const res = evaluateNotaryMatrix({
        vehicleModel: 'Kia Rio',
        previousRentalsCount: 5,
        biometricVerified: true,
        thirdPathEligible: false,
        identityMode: 'NOTARY',
        notaryOpen: true,
      });
      expect(res.result).toBe('NOTARY_STANDARD');
      expect(res.requiresApproval).toBe(false);
    });

    it('vehículo no prohibido FUERA de horario -> DOUBLE_DEPOSIT con requiresApproval=true y motivo HORARIO_NOTARIA_NO_COINCIDE', () => {
      const res = evaluateNotaryMatrix({
        vehicleModel: 'Kia Rio',
        previousRentalsCount: 0,
        biometricVerified: true,
        thirdPathEligible: false,
        identityMode: 'RENIEC',
        notaryOpen: false,
        notaryClosedReason: 'Horario de refrigerio (13:00 a 15:00)',
        nextAvailableSlotLabel: 'lunes 14/12/2026 15:00',
      });
      expect(res.result).toBe('DOUBLE_DEPOSIT');
      expect(res.policyVersion).toBe(NOTARY_POLICY_VERSION);
      expect(res.requiresApproval).toBe(true);
      expect(res.requiresResponsibilityDocument).toBe(true);
      expect(res.scheduleReasonCode).toBe('HORARIO_NOTARIA_NO_COINCIDE');
      expect(res.reason).toContain('lunes 14/12/2026 15:00');
    });

    it('tercera vía se mantiene independiente del horario cuando se solicita sin notaría (RENIEC); con NOTARY dentro de horario da NOTARY_STANDARD', () => {
      const thirdPathOpen = evaluateNotaryMatrix({
        vehicleModel: 'Suzuki Alto',
        previousRentalsCount: 3,
        biometricVerified: true,
        thirdPathEligible: true,
        identityMode: 'RENIEC',
        notaryOpen: true,
      });
      expect(thirdPathOpen.result).toBe('THIRD_PATH_ELIGIBLE');
      expect(thirdPathOpen.requiresApproval).toBe(true);
      expect(depositMultiplierFor(thirdPathOpen.result)).toBe(1);

      const thirdPathClosed = evaluateNotaryMatrix({
        vehicleModel: 'Suzuki Alto',
        previousRentalsCount: 3,
        biometricVerified: true,
        thirdPathEligible: true,
        identityMode: 'RENIEC',
        notaryOpen: false,
      });
      expect(thirdPathClosed.result).toBe('THIRD_PATH_ELIGIBLE');
      expect(depositMultiplierFor(thirdPathClosed.result)).toBe(1);

      const notaryWithinHours = evaluateNotaryMatrix({
        vehicleModel: 'Suzuki Alto',
        previousRentalsCount: 3,
        biometricVerified: true,
        thirdPathEligible: true,
        identityMode: 'NOTARY',
        notaryOpen: true,
      });
      expect(notaryWithinHours.result).toBe('NOTARY_STANDARD');
    });
  });

  describe('Cálculo de garantía y compatibilidad hacia atrás', () => {
    it('DOUBLE_DEPOSIT v3 sin autorización mantiene multiplicador x1; con autorización de Gerencia aplica exactamente 2x', () => {
      const unapproved = requiredGuarantee(500, 'DOUBLE_DEPOSIT', {
        policyVersion: 3,
        approvedBy: null,
      });
      expect(unapproved).toEqual({ baseAmount: '500.00', multiplier: 1, amount: '500.00' });

      const approved = requiredGuarantee(500, 'DOUBLE_DEPOSIT', {
        policyVersion: 3,
        approvedBy: 'uid-fiorella',
      });
      expect(approved).toEqual({ baseAmount: '500.00', multiplier: 2, amount: '1000.00' });
    });

    it('alquileres existentes con DOUBLE_DEPOSIT v2 (históricos) conservan 2x sin recalcularse', () => {
      const legacy = requiredGuarantee(500, 'DOUBLE_DEPOSIT', {
        policyVersion: 2,
        approvedBy: null,
      });
      expect(legacy).toEqual({ baseAmount: '500.00', multiplier: 2, amount: '1000.00' });
    });
  });

  describe('Aprobación de Gerencia y formalización de DOUBLE_DEPOSIT v3', () => {
    it('ApproveNotaryExceptionHandler permite aprobar DOUBLE_DEPOSIT para vehículo no prohibido', async () => {
      const rental = {
        id: 'rent-dd-1',
        status: 'NOTARY_EVALUATION',
        vehicleId: 'veh-1',
        version: 3,
        notaryEvaluation: {
          id: 'ne-1',
          rentalId: 'rent-dd-1',
          policyVersion: 3,
          result: 'DOUBLE_DEPOSIT',
          reason: 'Fuera de horario',
          evaluatedAt: new Date(),
          approvedBy: null,
          justification: null,
          scheduleReasonCode: 'HORARIO_NOTARIA_NO_COINCIDE',
          requestedAttendanceAt: limaDate('2026-12-20T10:30:00'),
        },
      };
      const approvedRental = { ...rental, status: 'CONTRACTING', version: 4 };
      const rentalsRepo = {
        findById: jest.fn().mockResolvedValue(rental),
        findVehicleById: jest.fn().mockResolvedValue({ id: 'veh-1', model: 'Kia Rio' }),
        approveNotaryException: jest.fn().mockResolvedValue(approvedRental),
      };
      const handler = new ApproveNotaryExceptionHandler(
        rentalsRepo as never,
        { authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1', roleId: 'role-gerencia' }) } as never,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as never,
        { run: jest.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn({})) } as never,
        { recordRentalEvent: jest.fn().mockResolvedValue(undefined) } as never,
        { publish: jest.fn().mockResolvedValue(undefined) } as never,
      );

      const out = await handler.execute(
        new ApproveNotaryExceptionCommand(
          'rent-dd-1',
          'uid-fiorella',
          'comp-1',
          'branch-1',
          3,
          'Autorizado por Gerencia: cliente llega domingo fuera del horario de notaría.',
        ),
      );
      expect(out.status).toBe('CONTRACTING');
      expect(rentalsRepo.approveNotaryException).toHaveBeenCalledTimes(1);
    });

    it('FormalizeContractHandler rechaza con 422 DOUBLE_DEPOSIT_APPROVAL_REQUIRED si falta autorización de Gerencia', async () => {
      const unapprovedRental = {
        id: 'rent-dd-2',
        status: 'NOTARY_EVALUATION',
        vehicleId: 'veh-1',
        vehicleDepositMinimum: 500,
        version: 3,
        notaryEvaluation: {
          policyVersion: 3,
          result: 'DOUBLE_DEPOSIT',
          approvedBy: null,
          identityMode: 'RENIEC',
          reniecVerified: true,
        },
      };
      const handler = new FormalizeContractHandler(
        { findById: jest.fn().mockResolvedValue(unapprovedRental) } as never,
        { resolve: jest.fn() } as never,
        { authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1', roleId: 'role-admin' }) } as never,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as never,
        { run: jest.fn() } as never,
        { recordRentalEvent: jest.fn() } as never,
        { publish: jest.fn() } as never,
      );

      await expect(
        handler.execute(
          new FormalizeContractCommand('rent-dd-2', 'uid-admin', 'comp-1', 'branch-1', 3, 'doc-ref-1', '500.00', 'PEN'),
        ),
      ).rejects.toBeInstanceOf(DoubleDepositApprovalRequiredError);
    });

    it('FormalizeContractHandler rechaza monto estándar (S/ 500) cuando DOUBLE_DEPOSIT autorizado exige 2x (S/ 1000)', async () => {
      const approvedDoubleRental = {
        id: 'rent-dd-3',
        status: 'CONTRACTING',
        vehicleId: 'veh-1',
        vehicleDepositMinimum: 500,
        version: 4,
        notaryEvaluation: {
          policyVersion: 3,
          result: 'DOUBLE_DEPOSIT',
          approvedBy: 'uid-fiorella',
          identityMode: 'RENIEC',
          reniecVerified: true,
        },
      };
      const handler = new FormalizeContractHandler(
        { findById: jest.fn().mockResolvedValue(approvedDoubleRental) } as never,
        { resolve: jest.fn() } as never,
        { authorize: jest.fn().mockResolvedValue({ organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1', roleId: 'role-admin' }) } as never,
        { assertAllowed: jest.fn().mockResolvedValue(undefined) } as never,
        { run: jest.fn() } as never,
        { recordRentalEvent: jest.fn() } as never,
        { publish: jest.fn() } as never,
      );

      await expect(
        handler.execute(
          new FormalizeContractCommand('rent-dd-3', 'uid-admin', 'comp-1', 'branch-1', 4, 'doc-ref-2', '500.00', 'PEN'),
        ),
      ).rejects.toBeInstanceOf(GuaranteeBelowRequiredError);
    });
  });
});

describe('Bloque G4 (API): Tipo de vehículo Miniván', () => {
  it('incluye MINIVAN con etiqueta exacta «Miniván» en el catálogo oficial', () => {
    expect(VEHICLE_CATEGORY_LABELS.MINIVAN).toBe('Miniván');
    expect(VEHICLE_CATEGORY_CATALOG).toContainEqual({ code: 'MINIVAN', label: 'Miniván' });
  });

  it('CreateVehicleHandler persiste category MINIVAN normalizado y sin romper la matriz notarial', async () => {
    const vehiclesRepo = {
      findByPlate: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((input) => Promise.resolve({ id: 'veh-minivan-1', ...input })),
    };
    const handler = new CreateVehicleHandler(
      vehiclesRepo as never,
      {
        authorize: jest.fn().mockResolvedValue({
          context: { organizationId: 'org-1', companyId: 'comp-1', branchId: 'branch-1', roleId: 'role-admin' },
        }),
      } as never,
      { recordFleetEvent: jest.fn().mockResolvedValue(undefined) } as never,
    );

    const created = await handler.execute(
      new CreateVehicleCommand(
        'uid-admin',
        'comp-1',
        'branch-1',
        'QAM-901',
        'Hyundai',
        'Staria QA',
        9, // passengerCapacity
        2026, // year
        'Blanco', // color
        'minivan', // category
        'AVAILABLE', // status
        260, // dailyRate
        undefined, // photoUrl
        undefined, // assignedBranchId
        600, // depositMinimum
        15, // fuelPrice
        false, // suitableForTrocha
        260, // rateNormal
        300, // ratePlus
        340, // rateLibre
        20, // fuelPenaltyPerLine
        16, // fuelMaxLines
      ),
    );
    expect(created.category).toBe('MINIVAN');
    expect(vehiclesRepo.create).toHaveBeenCalledWith(expect.objectContaining({ category: 'MINIVAN' }));

    // Miniván NO es vehículo prohibido sin notaría
    const notary = evaluateNotaryMatrix({
      vehicleModel: 'Hyundai Staria',
      previousRentalsCount: 0,
      biometricVerified: true,
      thirdPathEligible: false,
      identityMode: 'NOTARY',
      notaryOpen: true,
    });
    expect(notary.result).toBe('NOTARY_STANDARD');
  });
});
