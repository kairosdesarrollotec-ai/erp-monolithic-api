import { GetVehicleOperationalRecordDocumentHandler } from './get-vehicle-operational-record-document.handler';
import { BRANCH, COMPANY, buildFleetAccessService } from '../../testing/fleet-test-fixtures';
import { NotFoundException } from '@nestjs/common';
import { VehiclePhotoStoragePort } from '../ports/vehicle-photo-storage.port';

describe('GetVehicleOperationalRecordDocumentHandler (B4)', () => {
  const photoStorage: jest.Mocked<VehiclePhotoStoragePort> = {
    generateSignedUploadUrl: jest.fn(),
    generateSignedReadUrl: jest.fn().mockImplementation(async (url: string) => `https://signed.storage.com/${url}`),
  };

  it('obtiene la URL firmada del documento adjunto al Formato 05 RIO cuando existe en data', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicleOperationalRecord: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rec-1',
          formatType: 'FORMATO_05_RIO',
          operatingCompanyId: COMPANY,
          data: {
            documentUrl: 'https://storage.googleapis.com/test-bucket/rio.pdf',
            descripcion: 'Abolladura puerta derecha',
          },
        }),
      },
    } as any;

    const handler = new GetVehicleOperationalRecordDocumentHandler(access, prisma, photoStorage);
    const result = await handler.execute({
      firebaseUid: 'uid-1',
      companyId: COMPANY,
      branchId: BRANCH,
      recordId: 'rec-1',
    });

    expect(result.recordId).toBe('rec-1');
    expect(result.formatType).toBe('FORMATO_05_RIO');
    expect(result.documentUrl).toBe('https://signed.storage.com/https://storage.googleapis.com/test-bucket/rio.pdf');
    expect(photoStorage.generateSignedReadUrl).toHaveBeenCalledWith('https://storage.googleapis.com/test-bucket/rio.pdf');
  });

  it('lanza NotFoundException OPERATIONAL_DOCUMENT_NOT_FOUND si el registro no tiene archivo adjunto', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicleOperationalRecord: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rec-2',
          formatType: 'FORMATO_05_RIO',
          operatingCompanyId: COMPANY,
          data: {
            descripcion: 'Sin adjunto',
          },
        }),
      },
    } as any;

    const handler = new GetVehicleOperationalRecordDocumentHandler(access, prisma, photoStorage);
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        recordId: 'rec-2',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('lanza NotFoundException OPERATIONAL_RECORD_NOT_FOUND si el registro no existe en la empresa', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = {
      vehicleOperationalRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    } as any;

    const handler = new GetVehicleOperationalRecordDocumentHandler(access, prisma, photoStorage);
    await expect(
      handler.execute({
        firebaseUid: 'uid-1',
        companyId: COMPANY,
        branchId: BRANCH,
        recordId: 'rec-999',
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
