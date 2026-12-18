import { ForbiddenException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { RequestVehicleDocumentUploadSessionHandler } from './request-vehicle-document-upload-session.handler';
import { COMPANY, BRANCH, buildFleetAccessService, buildFleetVehicle, buildFleetVehicleRepository } from '../../testing/fleet-test-fixtures';
import type { WorkerRole } from '../../../users/domain/worker-role';

const build = (role: WorkerRole = 'GERENCIA', vehicleExists = true) => {
  const storage = {
    generateSignedDocumentUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://up', objectUrl: 'https://obj' }),
  };
  const { access } = buildFleetAccessService(role);
  const vehicles = buildFleetVehicleRepository(vehicleExists ? buildFleetVehicle() : null);
  return { storage, handler: new RequestVehicleDocumentUploadSessionHandler(storage as never, access, vehicles) };
};

const base = {
  firebaseUid: 'uid-1',
  companyId: COMPANY,
  branchId: BRANCH,
  vehicleId: 'veh-1',
  type: 'SOAT',
  contentType: 'application/pdf',
  sizeBytes: 1024,
};

describe('RequestVehicleDocumentUploadSessionHandler', () => {
  it('Gerencia obtiene la URL firmada (PDF)', async () => {
    const { handler, storage } = build();
    await expect(handler.execute(base)).resolves.toEqual({ uploadUrl: 'https://up', objectUrl: 'https://obj' });
    expect(storage.generateSignedDocumentUploadUrl).toHaveBeenCalledWith({
      companyId: COMPANY,
      vehicleId: 'veh-1',
      documentType: 'SOAT',
      contentType: 'application/pdf',
      extension: 'pdf',
    });
  });

  it.each([
    ['image/jpeg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
  ])('acepta %s', async (contentType, extension) => {
    const { handler, storage } = build();
    await handler.execute({ ...base, contentType });
    expect(storage.generateSignedDocumentUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ extension }));
  });

  it('rechaza formatos no permitidos (400)', async () => {
    const { handler } = build();
    await expect(handler.execute({ ...base, contentType: 'application/zip' })).rejects.toMatchObject({
      code: 'VEHICLE_DOCUMENT_FILE_INVALID',
    });
  });

  it('rechaza un tipo de documento desconocido (400)', async () => {
    const { handler } = build();
    await expect(handler.execute({ ...base, type: 'LICENCIA' })).rejects.toMatchObject({
      code: 'VEHICLE_DOCUMENT_TYPE_INVALID',
    });
  });

  it('rechaza archivos de más de 10 MB (413) y acepta exactamente 10 MB', async () => {
    const { handler } = build();
    await expect(handler.execute({ ...base, sizeBytes: 10 * 1024 * 1024 + 1 })).rejects.toBeInstanceOf(PayloadTooLargeException);
    await expect(handler.execute({ ...base, sizeBytes: 10 * 1024 * 1024 })).resolves.toBeDefined();
  });

  it('un rol de Campo no puede pedir la subida (403)', async () => {
    const { handler, storage } = build('CAMPO');
    await expect(handler.execute(base)).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.generateSignedDocumentUploadUrl).not.toHaveBeenCalled();
  });

  it('vehículo inexistente en la empresa (404)', async () => {
    const { handler } = build('GERENCIA', false);
    await expect(handler.execute(base)).rejects.toBeInstanceOf(NotFoundException);
  });
});
