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
});
