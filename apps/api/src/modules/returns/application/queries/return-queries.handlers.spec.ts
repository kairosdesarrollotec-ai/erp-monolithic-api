import { GetReturnHandler } from './get-return.handler';
import { GetReturnQuery } from './get-return.query';
import { ListReturnsHandler } from './list-returns.handler';
import { ListReturnsQuery } from './list-returns.query';
import { ListReturnEvidenceHandler } from './list-return-evidence.handler';
import { ListReturnEvidenceQuery } from './list-return-evidence.query';
import { ForbiddenException } from '@nestjs/common';
import { ReturnNotFoundError } from '../../domain/return-errors';
import { buildDeps, buildReturnRecord, TEST_SCOPE } from '../../testing/return-test-fixtures';

describe('Consultas de Devolución', () => {
  it('get: devuelve el expediente dentro del scope de la sesión (organización real de la asignación)', async () => {
    const deps = buildDeps({ role: 'AUDITORIA' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord());
    const found = await new GetReturnHandler(deps.access, deps.returns).execute(
      new GetReturnQuery('ret-1', 'uid-1', 'comp-1', 'branch-1'),
    );
    expect(found.id).toBe('ret-1');
    expect(deps.returns.findById).toHaveBeenCalledWith('ret-1', TEST_SCOPE);
  });

  it('get: O-69 + 2026-12-04 incluye desglose RNC, fuelMaxLines, deliveryOdometerKm, deliveryFuelLines y lecturas RNC', async () => {
    const deps = buildDeps({ role: 'AUDITORIA' });
    deps.returns.findById.mockResolvedValue(
      buildReturnRecord({ vehicleFuelPenaltyPerLine: 25, vehicleFuelMaxLines: 16 }),
    );
    const fuelReadings = {
      findLines: jest.fn().mockResolvedValue({
        deliveryLines: 16,
        returnLines: 8,
        deliveryOdometerKm: 45000,
        returnOdometerKm: 45800,
      }),
    };
    const found = await new GetReturnHandler(deps.access, deps.returns, undefined, fuelReadings as any).execute(
      new GetReturnQuery('ret-1', 'uid-1', 'comp-1', 'branch-1'),
    );
    expect(found.fuelPenaltyBreakdown).toEqual({
      source: 'RNC_LINES',
      deliveryLines: 16,
      returnLines: 8,
      missingLines: 8,
      pricePerLine: 25,
      fuelMaxLines: 16,
      totalAmount: 200,
    });
    expect(found.deliveryOdometerKm).toBe(45000);
    expect(found.deliveryFuelLines).toBe(16);
    expect(found.returnOdometerKm).toBe(45800);
    expect(found.returnFuelLines).toBe(8);
  });

  it('get: O-69 si falla la lectura del RNC responde sin desglose (no bloqueante)', async () => {
    const deps = buildDeps({ role: 'AUDITORIA' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord());
    const fuelReadings = { findLines: jest.fn().mockRejectedValue(new Error('db')) };
    const found = await new GetReturnHandler(deps.access, deps.returns, undefined, fuelReadings as any).execute(
      new GetReturnQuery('ret-1', 'uid-1', 'comp-1', 'branch-1'),
    );
    expect(found.fuelPenaltyBreakdown).toBeUndefined();
  });

  it('get: inexistente en el scope -> ReturnNotFoundError; rol RRHH no lee', async () => {
    const deps = buildDeps({ role: 'FINANZAS' });
    deps.returns.findById.mockResolvedValue(null);
    await expect(
      new GetReturnHandler(deps.access, deps.returns).execute(new GetReturnQuery('x', 'uid-1', 'comp-1', 'branch-1')),
    ).rejects.toThrow(ReturnNotFoundError);

    const forbidden = buildDeps({ role: 'RRHH' });
    await expect(
      new GetReturnHandler(forbidden.access, forbidden.returns).execute(new GetReturnQuery('x', 'uid-1', 'comp-1', 'branch-1')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('list: aplica scope, filtro de estado, límite y cursor keyset', async () => {
    const deps = buildDeps({ role: 'FRONT_OFFICE' });
    deps.returns.list.mockResolvedValue([buildReturnRecord()]);
    const cursor = { createdAt: new Date('2026-10-01T00:00:00Z'), id: 'ret-0' };
    const rows = await new ListReturnsHandler(deps.access, deps.returns).execute(
      new ListReturnsQuery('uid-1', 'comp-1', 'branch-1', 'INSPECCION', 10, cursor),
    );
    expect(rows).toHaveLength(1);
    expect(deps.returns.list).toHaveBeenCalledWith({ ...TEST_SCOPE, status: 'INSPECCION', limit: 10, cursor });
  });

  it('list evidence: valida que la devolución exista, lista la evidencia y firma las URLs', async () => {
    const deps = buildDeps({ role: 'CAMPO' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord());
    deps.returns.listEvidences.mockResolvedValue([
      {
        id: 'ev-1',
        returnId: 'ret-1',
        type: 'PHOTO',
        zone: 'FRONTAL',
        objectUrl: 'https://storage.googleapis.com/bucket/photo.jpg',
        uploadedBy: 'uid-1',
        uploadedAt: new Date(),
      },
    ]);
    const results = await new ListReturnEvidenceHandler(deps.access, deps.returns, deps.storage).execute(
      new ListReturnEvidenceQuery('ret-1', 'uid-1', 'comp-1', 'branch-1'),
    );
    expect(deps.returns.listEvidences).toHaveBeenCalledWith('ret-1', TEST_SCOPE);
    expect(deps.storage.signReadUrl).toHaveBeenCalledWith('https://storage.googleapis.com/bucket/photo.jpg');
    expect(results[0].objectUrl).toBe('signed-https://storage.googleapis.com/bucket/photo.jpg');

    deps.returns.findById.mockResolvedValue(null);
    await expect(
      new ListReturnEvidenceHandler(deps.access, deps.returns, deps.storage).execute(
        new ListReturnEvidenceQuery('x', 'uid-1', 'comp-1', 'branch-1'),
      ),
    ).rejects.toThrow(ReturnNotFoundError);
  });
});
