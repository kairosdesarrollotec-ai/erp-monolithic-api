import {
  assertLocalDatabaseUrl,
  assertNotProduction,
  buildDemoDataset,
  DEMO_RESERVATION_AMOUNT,
  limaCalendarDate,
} from '../../prisma/seed-demo.lib';
import { DEFAULT_HR_AREAS } from '../modules/hr-administration/domain/hr-area-rules';

describe('seed demo local', () => {
  const context = {
    organizationId: 'org-1',
    companyId: 'c0c0c0c0-0000-4000-8000-000000000001',
    branchId: 'b0b0b0b0-0000-4000-8000-000000000001',
    now: new Date('2026-10-19T15:00:00Z'),
  };

  it('nunca permite ejecutar el seed contra produccion o una base remota', () => {
    expect(() => assertNotProduction({ NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertLocalDatabaseUrl('DATABASE_URL', 'postgresql://kairos:x@db.example.com/kairos')).toThrow();
    expect(() => assertLocalDatabaseUrl('DATABASE_URL', 'postgresql://kairos:x@localhost/kairos')).not.toThrow();
  });

  it('genera datos DEMO coherentes para las reglas de garantia y capacidad', () => {
    const dataset = buildDemoDataset(context);
    const confirmed = dataset.reservations.find((reservation) => reservation.status === 'CONFIRMED');
    const vehicle = dataset.vehicles.find((item) => item.id === confirmed?.vehicleId);

    expect(Number(vehicle?.depositMinimum)).toBeGreaterThanOrEqual(Number(DEMO_RESERVATION_AMOUNT));
    expect(dataset.vehicles.find((item) => item.plate === 'DEM-103')?.passengerCapacity).toBe(2);
    expect(limaCalendarDate(new Date('2026-10-20T03:00:00Z')).toISOString()).toBe('2026-10-19T00:00:00.000Z');
  });

  it('el catalogo de areas del demo es el mismo que DEFAULT_HR_AREAS (9 areas, sin duplicados de codigo)', () => {
    const data = buildDemoDataset(context);
    const codes = data.hrAreas.map((a) => a.code).sort();
    expect(codes).toEqual(DEFAULT_HR_AREAS.map((a) => a.code).sort());
    expect(new Set(codes).size).toBe(9);
    expect(data.hrAreas.find((a) => a.code === 'GERENCIA_GENERAL')?.name).toBe('Gerencia General / Subgerencia');
  });

  it('gastos: incluye 7 categorías y 6 gastos de ejemplo (con y sin vehículo, uno anulado)', () => {
    const data = buildDemoDataset(context);
    expect(data.expenseCategories).toHaveLength(7);
    const codes = new Set(data.expenseCategories.map((c) => c.code));
    expect(codes).toEqual(
      new Set(['LUZ', 'AGUA', 'COMBUSTIBLE', 'REPUESTOS', 'TALLER_MECANICO', 'ENVIO_REPUESTOS', 'OTROS_GASTOS']),
    );

    expect(data.expenses).toHaveLength(6);
    const active = data.expenses.filter((e) => e.status === 'ACTIVE');
    const voided = data.expenses.filter((e) => e.status === 'VOIDED');
    expect(active).toHaveLength(5);
    expect(voided).toHaveLength(1);

    expect(voided[0].voidReason).toBeDefined();
    expect(voided[0].voidReason!.length).toBeGreaterThanOrEqual(5);
    expect(voided[0].voidedBy).toBeDefined();
    expect(voided[0].voidedAt).toBeDefined();

    const withVehicle = data.expenses.filter((e) => e.vehicleId !== null);
    const withoutVehicle = data.expenses.filter((e) => e.vehicleId === null);
    expect(withVehicle.length).toBeGreaterThan(0);
    expect(withoutVehicle.length).toBeGreaterThan(0);
  });
});
