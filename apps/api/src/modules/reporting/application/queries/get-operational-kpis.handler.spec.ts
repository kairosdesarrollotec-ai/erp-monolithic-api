import { ForbiddenException } from '@nestjs/common';
import { DomainBadRequestError } from '../../../../common/domain/domain-errors';
import { GetOperationalKpisHandler } from './get-operational-kpis.handler';
import { GetOperationalKpisQuery } from './get-operational-kpis.query';
import { validateDateRange } from './reporting.utils';

/**
 * REP-01 — Pruebas del handler de KPIs operativos.
 * BR-REP-001: requiere REPORT.READ_OPERATIONAL.
 * BR-REP-004: aislamiento multiempresa — todas las queries filtran por operatingCompanyId.
 * BR-REP-005: rango maximo 90 dias.
 */

function buildMockPrisma() {
  return {
    rental: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    reservation: {
      count: jest.fn().mockResolvedValue(0),
    },
    rentalReturn: {
      count: jest.fn().mockResolvedValue(0),
    },
    vehicle: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    incident: {
      count: jest.fn().mockResolvedValue(0),
    },
  };
}

function buildMockAvailabilityService() {
  return {
    checkAvailabilityBatch: jest.fn().mockResolvedValue(new Map()),
  };
}

function buildWorkContext(companyId = 'comp-1', branchId = 'branch-1') {
  return {
    authorize: jest.fn().mockResolvedValue({
      organizationId: 'org-1',
      companyId,
      branchId,
      roleId: 'role-OPS_MANAGER',
      roleName: 'OPS_MANAGER',
      roleKey: 'OPS_MANAGER',
    }),
  };
}

function buildMatrixAuth(allowed = true) {
  if (allowed) {
    return { assertAllowed: jest.fn().mockResolvedValue(undefined) };
  }
  return {
    assertAllowed: jest.fn().mockRejectedValue(
      new ForbiddenException({ code: 'ROLE_NOT_ALLOWED', detail: 'Sin permiso REPORT.READ_OPERATIONAL' }),
    ),
  };
}

/** Fechas dentro del limite de 90 dias. */
function validDates() {
  return {
    dateFrom: new Date('2026-01-01'),
    dateTo: new Date('2026-03-01'),
  };
}

describe('GetOperationalKpisHandler (REP-01 / BDD-REP-001)', () => {
  describe('P0 — Aislamiento multiempresa (BR-REP-004)', () => {
    it('todas las queries de conteo incluyen operatingCompanyId del contexto de trabajo', async () => {
      const companyId = 'comp-velox';
      const branchId = 'branch-lima';
      const workContext = buildWorkContext(companyId, branchId);
      const matrixAuth = buildMatrixAuth(true);
      const prisma = buildMockPrisma();

      const handler = new GetOperationalKpisHandler(
        workContext as any,
        matrixAuth as any,
        prisma as any,
        buildMockAvailabilityService() as any,
      );
      const { dateFrom, dateTo } = validDates();
      await handler.execute(new GetOperationalKpisQuery('uid-1', companyId, branchId, dateFrom, dateTo));

      // rental.count — alquileres activos
      expect(prisma.rental.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ operatingCompanyId: companyId }),
        }),
      );

      // reservation.count — reservas confirmadas
      expect(prisma.reservation.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ operatingCompanyId: companyId }),
        }),
      );

      // rentalReturn.count — devoluciones pendientes
      expect(prisma.rentalReturn.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ operatingCompanyId: companyId }),
        }),
      );

      // vehicle.count — vehiculos disponibles y total
      expect(prisma.vehicle.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ operatingCompanyId: companyId }),
        }),
      );

      // incident.count — incidencias abiertas
      expect(prisma.incident.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ operatingCompanyId: companyId }),
        }),
      );

      // rental.findMany — alquileres diarios en el rango
      expect(prisma.rental.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ operatingCompanyId: companyId }),
        }),
      );
    });
  });

  describe('Total de flota', () => {
    it('totalVehicles cuenta todos los estados y no solo los AVAILABLE', async () => {
      const prisma = buildMockPrisma();
      prisma.vehicle.findMany.mockResolvedValue([{ id: 'v1' }, { id: 'v2' }]);
      prisma.vehicle.count.mockImplementation(({ where }: any) =>
        Promise.resolve(where.status === 'RENTED' ? 1 : 4),
      );
      const availability = {
        checkAvailabilityBatch: jest.fn().mockResolvedValue(
          new Map([
            ['v1', { available: true }],
            ['v2', { available: true }],
          ]),
        ),
      };
      const handler = new GetOperationalKpisHandler(
        buildWorkContext() as any,
        buildMatrixAuth(true) as any,
        prisma as any,
        availability as any,
      );
      const { dateFrom, dateTo } = validDates();
      const res = await handler.execute(
        new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo),
      );
      expect(res.kpis.availableVehicles + res.kpis.blockedVehicles).toBe(2);
      expect(res.kpis.totalVehicles).toBe(4);
      expect(res.kpis.rentedVehicles).toBe(1);
    });
  });

  describe('BR-REP-005 — Validacion de rango de fechas maximo 90 dias', () => {
    it('lanza DomainBadRequestError con codigo RANGE_EXCEEDS_MAX cuando el rango supera 90 dias', async () => {
      const workContext = buildWorkContext();
      const matrixAuth = buildMatrixAuth(true);
      const prisma = buildMockPrisma();

      const handler = new GetOperationalKpisHandler(
        workContext as any,
        matrixAuth as any,
        prisma as any,
        buildMockAvailabilityService() as any,
      );
      const dateFrom = new Date('2026-01-01');
      const dateTo = new Date('2026-05-01'); // 120 dias — supera el limite

      await expect(
        handler.execute(new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo)),
      ).rejects.toThrow(DomainBadRequestError);

      await expect(
        handler.execute(new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo)),
      ).rejects.toMatchObject({ code: 'RANGE_EXCEEDS_MAX', httpStatus: 400 });
    });

    it('lanza DomainBadRequestError con codigo INVALID_DATE_RANGE cuando dateFrom es posterior a dateTo', async () => {
      const workContext = buildWorkContext();
      const matrixAuth = buildMatrixAuth(true);
      const prisma = buildMockPrisma();

      const handler = new GetOperationalKpisHandler(
        workContext as any,
        matrixAuth as any,
        prisma as any,
        buildMockAvailabilityService() as any,
      );

      await expect(
        handler.execute(
          new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', new Date('2026-05-01'), new Date('2026-01-01')),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_DATE_RANGE', httpStatus: 400 });
    });

    it('acepta rango de exactamente 90 dias inclusivos sin lanzar error', () => {
      const dateFrom = new Date('2026-01-01');
      const dateTo = new Date('2026-03-31'); // 90 dias calendario inclusivos

      // validateDateRange es la funcion pura que el handler delega — se prueba directamente
      expect(() => validateDateRange(dateFrom, dateTo)).not.toThrow();
    });
  });

  describe('BR-REP-001 — Permiso REPORT.READ_OPERATIONAL', () => {
    it('lanza ForbiddenException cuando el rol no tiene permiso REPORT.READ_OPERATIONAL', async () => {
      const workContext = buildWorkContext();
      const matrixAuth = buildMatrixAuth(false); // assertAllowed lanza ForbiddenException

      const handler = new GetOperationalKpisHandler(workContext as any, matrixAuth as any, {} as any, {} as any);
      const { dateFrom, dateTo } = validDates();

      await expect(
        handler.execute(new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo)),
      ).rejects.toThrow(ForbiddenException);

      expect(matrixAuth.assertAllowed).toHaveBeenCalledWith(
        'org-1',
        'role-OPS_MANAGER',
        'REPORT',
        'READ_OPERATIONAL',
        expect.any(Object),
      );
    });

    it('invoca assertAllowed con el modulo REPORT y accion READ_OPERATIONAL', async () => {
      const workContext = buildWorkContext();
      const matrixAuth = buildMatrixAuth(true);
      const prisma = buildMockPrisma();

      const handler = new GetOperationalKpisHandler(
        workContext as any,
        matrixAuth as any,
        prisma as any,
        buildMockAvailabilityService() as any,
      );
      const { dateFrom, dateTo } = validDates();
      await handler.execute(new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo));

      expect(matrixAuth.assertAllowed).toHaveBeenCalledWith(
        'org-1',
        'role-OPS_MANAGER',
        'REPORT',
        'READ_OPERATIONAL',
        expect.objectContaining({ companyId: 'comp-1', branchId: 'branch-1' }),
      );
    });
  });

  describe('Estructura de la respuesta', () => {
    it('Flota con vehículos bloqueados: availableVehicles cuenta solo los no bloqueados y blockedVehicles reporta los pendientes', async () => {
      const workContext = buildWorkContext('comp-1', 'branch-1');
      const matrixAuth = buildMatrixAuth(true);
      const prisma = buildMockPrisma();

      // Flota de 7 vehículos: 3 RENTED, 4 AVAILABLE (2 sin observaciones, 2 bloqueados por Formato 05)
      prisma.vehicle.count
        .mockResolvedValueOnce(4)  // AVAILABLE en SQL
        .mockResolvedValueOnce(7)  // total vehículos
        .mockResolvedValueOnce(3); // RENTED

      // Mock findMany para los vehículos candidatos AVAILABLE
      (prisma.vehicle as any).findMany = jest.fn().mockResolvedValue([
        { id: 'veh-1' },
        { id: 'veh-2' },
        { id: 'veh-3' },
        { id: 'veh-4' },
      ]);

      const availabilityService = {
        checkAvailabilityBatch: jest.fn().mockResolvedValue(
          new Map([
            ['veh-1', { available: true, blockingReasons: [], warnings: [] }],
            ['veh-2', { available: true, blockingReasons: [], warnings: [] }],
            ['veh-3', { available: false, blockingReasons: ['Formato 05 RIO con observación pendiente'], warnings: [] }],
            ['veh-4', { available: false, blockingReasons: ['Formato 05 RIO con observación pendiente'], warnings: [] }],
          ]),
        ),
      };

      const handler = new GetOperationalKpisHandler(
        workContext as any,
        matrixAuth as any,
        prisma as any,
        availabilityService as any,
      );
      const { dateFrom, dateTo } = validDates();
      const result = await handler.execute(
        new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo),
      );

      expect(result.kpis.availableVehicles).toBe(2); // NO 4
      expect(result.kpis.blockedVehicles).toBe(2);
    });

    it('retorna la estructura correcta con valores de conteo del mock', async () => {
      const workContext = buildWorkContext('comp-1', 'branch-1');
      const matrixAuth = buildMatrixAuth(true);
      const prisma = buildMockPrisma();

      // Configurar conteos especificos
      prisma.rental.count
        .mockResolvedValueOnce(3)  // alquileres activos
        .mockResolvedValueOnce(10) // total vehiculos — no, vehicle.count se usa para esto
      prisma.reservation.count.mockResolvedValue(2);
      prisma.rentalReturn.count.mockResolvedValue(1);
      prisma.vehicle.count
        .mockResolvedValueOnce(5)  // AVAILABLE
        .mockResolvedValueOnce(20) // total
        .mockResolvedValueOnce(8); // RENTED
      prisma.incident.count.mockResolvedValue(4);

      const handler = new GetOperationalKpisHandler(
        workContext as any,
        matrixAuth as any,
        prisma as any,
        buildMockAvailabilityService() as any,
      );
      const { dateFrom, dateTo } = validDates();
      const result = await handler.execute(
        new GetOperationalKpisQuery('uid-1', 'comp-1', 'branch-1', dateFrom, dateTo),
      );

      expect(result.companyId).toBe('comp-1');
      expect(result.branchId).toBe('branch-1');
      expect(result.kpis).toBeDefined();
      expect(result.kpis.activeRentals).toBe(3);
      expect(result.kpis.activeReservations).toBe(2);
      expect(result.kpis.pendingReturns).toBe(1);
      expect(result.kpis.openIncidents).toBe(4);
      expect(result.kpis.dailyRentals).toEqual([]);
      expect(result.generatedAt).toBeDefined();
    });
  });
});
