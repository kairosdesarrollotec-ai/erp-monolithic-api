import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ListVehicleDocumentsHandler } from './list-vehicle-documents.handler';
import { COMPANY, BRANCH, buildFleetAccessService, buildFleetVehicle, buildFleetVehicleRepository } from '../../testing/fleet-test-fixtures';

// 18-dic-2026 12:00 Lima
const clock = { now: () => new Date('2026-12-18T17:00:00Z') };

const row = (type: string, expiresAt: string | null) => ({
  type,
  fileUrl: `https://storage.googleapis.com/b/vehicle-documents/${COMPANY}/veh-1/${type}.pdf`,
  contentType: 'application/pdf',
  fileName: `${type}.pdf`,
  expiresAt: expiresAt ? new Date(`${expiresAt}T00:00:00Z`) : null,
  updatedAt: new Date('2026-12-17T10:00:00Z'),
  updatedByUid: 'uid-9',
});

function build(rows: ReturnType<typeof row>[], opts: { role?: 'GERENCIA' | 'forbidden'; canViewActors?: boolean; vehicleExists?: boolean } = {}) {
  const prisma = { vehicleDocument: { findMany: jest.fn().mockResolvedValue(rows) } };
  const storage = { generateSignedReadUrl: jest.fn().mockImplementation(async (u: string) => `${u}?signed=1`) };
  const registeredBy = {
    canViewActors: jest.fn().mockResolvedValue(opts.canViewActors ?? true),
    resolveActors: jest.fn().mockResolvedValue(new Map([['uid-9', { correo: 'gerencia@velox.pe', nombre: 'Gerencia' }]])),
  };
  const { access } = buildFleetAccessService(opts.role ?? 'GERENCIA');
  const vehicles = buildFleetVehicleRepository(opts.vehicleExists === false ? null : buildFleetVehicle());
  const handler = new ListVehicleDocumentsHandler(prisma as never, access, vehicles, storage as never, clock, registeredBy as never);
  return { handler, storage, registeredBy };
}

const query = { firebaseUid: 'uid-1', companyId: COMPANY, branchId: BRANCH, vehicleId: 'veh-1' };

describe('ListVehicleDocumentsHandler', () => {
  it('devuelve siempre los 3 tipos; sin cargar = FALTANTE con todo en null', async () => {
    const { handler } = build([]);
    const { items } = await handler.execute(query);
    expect(items.map((i) => i.type)).toEqual(['PROPERTY_CARD', 'SOAT', 'TECHNICAL_REVIEW']);
    for (const item of items) {
      expect(item).toEqual({
        type: item.type,
        status: 'FALTANTE',
        expiresAt: null,
        daysToExpire: null,
        fileUrl: null,
        contentType: null,
        fileName: null,
        updatedAt: null,
        updatedByEmail: null,
      });
    }
  });

  it('calcula estado y días con la fecha de hoy en Lima, firma la URL y resuelve el correo', async () => {
    const { handler } = build([row('PROPERTY_CARD', null), row('SOAT', '2026-12-28'), row('TECHNICAL_REVIEW', '2026-12-17')]);
    const { items } = await handler.execute(query);
    const byType = Object.fromEntries(items.map((i) => [i.type, i]));
    expect(byType.PROPERTY_CARD).toMatchObject({ status: 'VIGENTE', expiresAt: null, daysToExpire: null });
    expect(byType.SOAT).toMatchObject({ status: 'POR_VENCER', daysToExpire: 10, expiresAt: '2026-12-28' });
    expect(byType.TECHNICAL_REVIEW).toMatchObject({ status: 'VENCIDO', daysToExpire: -1 });
    expect(byType.SOAT.fileUrl).toContain('?signed=1');
    expect(byType.SOAT.updatedByEmail).toBe('gerencia@velox.pe');
    expect(byType.SOAT.updatedAt).toBe('2026-12-17T10:00:00.000Z');
  });

  it('sin AUDIT.VIEW_ACTORS el correo no se expone', async () => {
    const { handler, registeredBy } = build([row('SOAT', '2027-06-01')], { canViewActors: false });
    const { items } = await handler.execute(query);
    expect(items.find((i) => i.type === 'SOAT')?.updatedByEmail).toBeNull();
    expect(registeredBy.resolveActors).not.toHaveBeenCalled();
  });

  it('sin acceso a Flota (403) y vehículo inexistente (404)', async () => {
    await expect(build([], { role: 'forbidden' }).handler.execute(query)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build([], { vehicleExists: false }).handler.execute(query)).rejects.toBeInstanceOf(NotFoundException);
  });
});
