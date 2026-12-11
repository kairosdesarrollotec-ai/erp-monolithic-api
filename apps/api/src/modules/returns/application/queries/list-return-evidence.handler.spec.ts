import { ListReturnEvidenceHandler } from './list-return-evidence.handler';
import { ListReturnEvidenceQuery } from './list-return-evidence.query';
import { buildDeps, buildReturnRecord } from '../../testing/return-test-fixtures';

describe('ListReturnEvidenceHandler (R9 - normalización zona Interior)', () => {
  it('colapsa filas heredadas (" interior ", "Interior", "INTERIOR") en una sola zona canónica INTERIOR y firma URLs sin exponer gs://', async () => {
    const deps = buildDeps({ role: 'CAMPO' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord({ id: 'ret-r9-qa', status: 'INSPECCION' }));
    deps.returns.listEvidences.mockResolvedValue([
      {
        id: 'rev-1',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-r9-qa',
        type: 'PHOTO',
        zone: ' interior ',
        objectUrl: 'https://storage.googleapis.com/bucket/ret-int-1.jpg',
        uploadedBy: 'uid-1',
        uploadedAt: new Date(),
      },
      {
        id: 'rev-2',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-r9-qa',
        type: 'PHOTO',
        zone: 'Interior',
        objectUrl: 'https://storage.googleapis.com/bucket/ret-int-2.jpg',
        uploadedBy: 'uid-1',
        uploadedAt: new Date(),
      },
      {
        id: 'rev-3',
        organizationId: 'org-1',
        operatingCompanyId: 'comp-1',
        returnId: 'ret-r9-qa',
        type: 'VIDEO',
        zone: 'INTERIOR',
        objectUrl: 'https://storage.googleapis.com/bucket/ret-int-3.mp4',
        uploadedBy: 'uid-1',
        uploadedAt: new Date(),
      },
    ]);

    const storage = {
      generateSignedUploadUrl: jest.fn(),
      signReadUrl: jest.fn().mockImplementation(async (url: string) => `signed-${url}`),
    } as any;

    const handler = new ListReturnEvidenceHandler(deps.access, deps.returns, storage);
    const result = await handler.execute(new ListReturnEvidenceQuery('ret-r9-qa', 'uid-1', 'comp-1', 'branch-1'));

    expect(Array.from(new Set(result.map((r) => r.zone)))).toEqual(['INTERIOR']);
    expect(result.map((r) => ({ zone: r.zone, type: r.type }))).toEqual([
      { zone: 'INTERIOR', type: 'PHOTO' },
      { zone: 'INTERIOR', type: 'PHOTO' },
      { zone: 'INTERIOR', type: 'VIDEO' },
    ]);
    expect(result[0].objectUrl).toBe('signed-https://storage.googleapis.com/bucket/ret-int-1.jpg');
  });
});
