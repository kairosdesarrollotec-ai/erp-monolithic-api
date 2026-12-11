import { ListRentalEvidenceHandler } from './list-rental-evidence.handler';
import { ListRentalEvidenceQuery } from './list-rental-evidence.query';
import { RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { RentalEvidenceStoragePort } from '../ports/rental-evidence-storage.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { testRole } from '../../../users/testing/role-fixtures';
import { NotFoundException } from '@nestjs/common';

describe('ListRentalEvidenceHandler', () => {
  const fakeRental = {
    id: 'rent-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
  } as unknown as RentalRecord;

  const fakeEvidence = {
    id: 'ev-1',
    rentalId: 'rent-1',
    type: 'PHOTO' as const,
    zone: 'FRONTAL',
    objectUrl: 'https://storage.googleapis.com/bucket/front.jpg',
    uploadedBy: 'uid-1',
    uploadedAt: new Date(),
  };

  function buildDeps() {
    const evidence = {
      list: jest.fn().mockResolvedValue([fakeEvidence]),
    } as unknown as jest.Mocked<RentalEvidenceRepositoryPort>;

    const rentals = {
      findById: jest.fn().mockResolvedValue(fakeRental),
    } as unknown as jest.Mocked<RentalRepositoryPort>;

    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        ...testRole('FRONT_OFFICE'),
      }),
    } as unknown as jest.Mocked<WorkContextAuthorizationService>;

    const matrixAuth = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
      isAllowed: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<MatrixAuthorizationService>;

    const storage = {
      generateSignedUploadUrl: jest.fn(),
      signReadUrl: jest.fn().mockImplementation(async (url: string) => `signed-${url}`),
    } as unknown as jest.Mocked<RentalEvidenceStoragePort>;

    const handler = new ListRentalEvidenceHandler(evidence, rentals, workContext, matrixAuth, storage);
    return { handler, evidence, rentals, storage };
  }

  it('lista las evidencias del alquiler y firma las URLs', async () => {
    const { handler, rentals, evidence, storage } = buildDeps();
    const result = await handler.execute(
      new ListRentalEvidenceQuery('rent-1', 'uid-1', 'comp-1', 'branch-1'),
    );

    expect(rentals.findById).toHaveBeenCalledWith('rent-1', expect.objectContaining({ organizationId: 'org-1' }));
    expect(evidence.list).toHaveBeenCalledWith('rent-1', expect.objectContaining({ organizationId: 'org-1' }));
    expect(storage.signReadUrl).toHaveBeenCalledWith('https://storage.googleapis.com/bucket/front.jpg');
    expect(result[0].objectUrl).toBe('signed-https://storage.googleapis.com/bucket/front.jpg');
  });

  it('lanza NotFoundException si el alquiler no existe', async () => {
    const { handler, rentals } = buildDeps();
    rentals.findById.mockResolvedValue(null);

    await expect(
      handler.execute(new ListRentalEvidenceQuery('non-existent', 'uid-1', 'comp-1', 'branch-1')),
    ).rejects.toThrow(NotFoundException);
  });

  it('A8 (Hallazgo 7): devuelve fotos de zona INTERIOR sin filtrar ni truncar y normaliza casing heredado', async () => {
    const { handler, evidence } = buildDeps();
    const thirtyFivePhotos = [
      ...Array.from({ length: 30 }, (_, i) => ({
        ...fakeEvidence,
        id: `ev-front-${i}`,
        zone: 'FRONTAL',
        objectUrl: `https://storage.googleapis.com/bucket/front-${i}.jpg`,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        ...fakeEvidence,
        id: `ev-int-${i}`,
        zone: i === 0 ? ' interior ' : 'INTERIOR',
        objectUrl: `https://storage.googleapis.com/bucket/interior-${i}.jpg`,
      })),
    ];
    evidence.list.mockResolvedValue(thirtyFivePhotos);

    const result = await handler.execute(
      new ListRentalEvidenceQuery('rent-1', 'uid-1', 'comp-1', 'branch-1'),
    );

    expect(result).toHaveLength(35);
    const interiorPhotos = result.filter((item) => item.zone === 'INTERIOR' && item.type === 'PHOTO');
    expect(interiorPhotos).toHaveLength(5);
    expect(interiorPhotos[0].objectUrl).toBe('signed-https://storage.googleapis.com/bucket/interior-0.jpg');
  });

  it('R9 (Hallazgo 7): colapsa filas heredadas (" interior ", "Interior", "INTERIOR") en una sola zona canónica INTERIOR preservando type', async () => {
    const { handler, evidence } = buildDeps();
    evidence.list.mockResolvedValue([
      { ...fakeEvidence, id: 'ev-leg-1', type: 'PHOTO', zone: ' interior ', objectUrl: 'https://storage.googleapis.com/bucket/int-1.jpg' },
      { ...fakeEvidence, id: 'ev-leg-2', type: 'PHOTO', zone: 'Interior', objectUrl: 'https://storage.googleapis.com/bucket/int-2.jpg' },
      { ...fakeEvidence, id: 'ev-leg-3', type: 'VIDEO', zone: 'INTERIOR', objectUrl: 'https://storage.googleapis.com/bucket/int-3.mp4' },
    ]);

    const result = await handler.execute(
      new ListRentalEvidenceQuery('rent-1', 'uid-1', 'comp-1', 'branch-1'),
    );

    const distinctZones = Array.from(new Set(result.map((r) => r.zone)));
    expect(distinctZones).toEqual(['INTERIOR']);
    expect(result.map((r) => ({ zone: r.zone, type: r.type }))).toEqual([
      { zone: 'INTERIOR', type: 'PHOTO' },
      { zone: 'INTERIOR', type: 'PHOTO' },
      { zone: 'INTERIOR', type: 'VIDEO' },
    ]);
  });
});
