import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UpsertVehicleDocumentHandler } from './upsert-vehicle-document.handler';
import { COMPANY, BRANCH, ORG, buildFleetAccessService, buildFleetVehicle, buildFleetVehicleRepository } from '../../testing/fleet-test-fixtures';
import type { WorkerRole } from '../../../users/domain/worker-role';

const OBJECT_URL = `https://storage.googleapis.com/bucket/vehicle-documents/${COMPANY}/veh-1/soat-1.pdf?X-Goog-Signature=abc`;
const CLEAN_URL = `https://storage.googleapis.com/bucket/vehicle-documents/${COMPANY}/veh-1/soat-1.pdf`;

const row = (over: Record<string, unknown> = {}) => ({
  id: 'doc-1',
  organizationId: ORG,
  operatingCompanyId: COMPANY,
  vehicleId: 'veh-1',
  type: 'SOAT',
  fileUrl: CLEAN_URL,
  contentType: 'application/pdf',
  fileName: 'soat.pdf',
  expiresAt: new Date('2027-05-01T00:00:00Z'),
  version: 1,
  createdAt: new Date(),
  updatedAt: new Date('2026-12-18T17:00:00Z'),
  createdByUid: 'uid-1',
  updatedByUid: 'uid-1',
  ...over,
});

function build(opts: { role?: WorkerRole; existing?: ReturnType<typeof row> | null; vehicleExists?: boolean; updateCount?: number } = {}) {
  const prisma = {
    vehicleDocument: {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce(opts.existing ?? null)
        .mockImplementation(async () => row({ version: (opts.existing?.version ?? 0) + 1 })),
      create: jest.fn().mockImplementation(async ({ data }) => row({ ...data, version: 1 })),
      updateMany: jest.fn().mockResolvedValue({ count: opts.updateCount ?? 1 }),
    },
  };
  const audit = { recordFleetEvent: jest.fn().mockResolvedValue(undefined) };
  const { access } = buildFleetAccessService(opts.role ?? 'GERENCIA');
  const vehicles = buildFleetVehicleRepository(opts.vehicleExists === false ? null : buildFleetVehicle());
  const clock = { now: () => new Date('2026-12-18T17:00:00Z') };
  const handler = new UpsertVehicleDocumentHandler(prisma as never, access, vehicles, audit as never, clock);
  return { handler, prisma, audit };
}

const cmd = (over: Record<string, unknown> = {}) => ({
  firebaseUid: 'uid-1',
  companyId: COMPANY,
  branchId: BRANCH,
  vehicleId: 'veh-1',
  type: 'SOAT',
  objectUrl: OBJECT_URL,
  contentType: 'application/pdf',
  fileName: ' soat.pdf ',
  expiresAt: '2027-05-01',
  ...over,
});

describe('UpsertVehicleDocumentHandler', () => {
  it('registra un SOAT nuevo, limpia la firma de la URL y audita VEHICLE_DOCUMENT_REGISTERED', async () => {
    const { handler, prisma, audit } = build();
    const item = await handler.execute(cmd());
    const data = prisma.vehicleDocument.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      organizationId: ORG,
      operatingCompanyId: COMPANY,
      vehicleId: 'veh-1',
      type: 'SOAT',
      fileUrl: CLEAN_URL,
      fileName: 'soat.pdf',
      expiresAt: new Date('2027-05-01T00:00:00.000Z'),
      createdByUid: 'uid-1',
    });
    expect(item).toMatchObject({ type: 'SOAT', status: 'VIGENTE', expiresAt: '2027-05-01' });
    expect(audit.recordFleetEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'VEHICLE_DOCUMENT_REGISTERED', vehicleId: 'veh-1', actorUserId: 'uid-1' }),
    );
  });

  it('reemplaza el documento vigente con versión optimista (+1) y deja el historial en la auditoría', async () => {
    const { handler, prisma, audit } = build({ existing: row() });
    await handler.execute(cmd({ expiresAt: '2028-05-01' }));
    expect(prisma.vehicleDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'doc-1', version: 1 }, data: expect.objectContaining({ version: 2 }) }),
    );
    const event = audit.recordFleetEvent.mock.calls[0][0];
    expect(event.action).toBe('VEHICLE_DOCUMENT_REPLACED');
    expect(event.changes).toMatchObject({
      version: { from: 1, to: 2 },
      expiresAt: { from: '2027-05-01', to: '2027-05-01' },
    });
    expect(event.changes.fileUrl.from).toBe(CLEAN_URL);
  });

  it('409 si otra persona modificó el documento (updateMany no afecta filas)', async () => {
    const { handler } = build({ existing: row(), updateCount: 0 });
    await expect(handler.execute(cmd())).rejects.toMatchObject({ code: 'VEHICLE_DOCUMENT_VERSION_CONFLICT' });
  });

  it('409 si expectedVersion no coincide con la versión actual', async () => {
    const { handler, prisma } = build({ existing: row({ version: 3 }) });
    await expect(handler.execute(cmd({ expectedVersion: 2 }))).rejects.toMatchObject({
      code: 'VEHICLE_DOCUMENT_VERSION_CONFLICT',
    });
    expect(prisma.vehicleDocument.updateMany).not.toHaveBeenCalled();
  });

  it.each(['SOAT', 'TECHNICAL_REVIEW'])('%s exige fecha de vencimiento', async (type) => {
    const { handler } = build();
    await expect(handler.execute(cmd({ type, expiresAt: undefined }))).rejects.toMatchObject({
      code: 'VEHICLE_DOCUMENT_EXPIRY_REQUIRED',
    });
  });

  it('la tarjeta de propiedad no exige fecha', async () => {
    const { handler, prisma } = build();
    await handler.execute(cmd({ type: 'PROPERTY_CARD', expiresAt: null }));
    expect(prisma.vehicleDocument.create.mock.calls[0][0].data.expiresAt).toBeNull();
  });

  it('permite registrar un documento ya vencido (fecha pasada) y lo muestra como VENCIDO', async () => {
    const { handler } = build();
    const item = await handler.execute(cmd({ expiresAt: '2026-12-01' }));
    expect(item.status).toBe('VENCIDO');
  });

  it.each(['2026-02-30', '18/12/2026', '1999-01-01', '2101-01-01'])('rechaza la fecha inválida %s', async (expiresAt) => {
    const { handler } = build();
    await expect(handler.execute(cmd({ expiresAt }))).rejects.toMatchObject({ code: 'VEHICLE_DOCUMENT_EXPIRY_INVALID' });
  });

  it('rechaza un objectUrl que no es de este vehículo/empresa', async () => {
    const { handler } = build();
    await expect(
      handler.execute(cmd({ objectUrl: 'https://storage.googleapis.com/bucket/vehicle-documents/otra-empresa/veh-1/x.pdf' })),
    ).rejects.toMatchObject({ code: 'VEHICLE_DOCUMENT_FILE_INVALID' });
  });

  it('rechaza tipo de archivo y tipo de documento inválidos', async () => {
    const { handler } = build();
    await expect(handler.execute(cmd({ contentType: 'text/html' }))).rejects.toMatchObject({ code: 'VEHICLE_DOCUMENT_FILE_INVALID' });
    await expect(handler.execute(cmd({ type: 'OTRO' }))).rejects.toMatchObject({ code: 'VEHICLE_DOCUMENT_TYPE_INVALID' });
  });

  it('Campo no puede registrar documentos (403) y no se escribe nada', async () => {
    const { handler, prisma } = build({ role: 'CAMPO' });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.vehicleDocument.create).not.toHaveBeenCalled();
  });

  it('vehículo inexistente (404)', async () => {
    const { handler } = build({ vehicleExists: false });
    await expect(handler.execute(cmd())).rejects.toBeInstanceOf(NotFoundException);
  });
});
