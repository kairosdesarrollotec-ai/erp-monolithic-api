import { NotFoundException } from '@nestjs/common';
import { GetResponsibilityTemplateHandler } from './get-responsibility-template.handler';
import { GetResponsibilityTemplateQuery } from './get-responsibility-template.query';
import { ReturnNotFoundError } from '../../domain/return-errors';
import { buildDeps, buildReturnRecord, TEST_SCOPE } from '../../testing/return-test-fixtures';
import { TemplateRecord, TemplateRepositoryPort } from '../../../templates/application/ports/template-repository.port';
import { TemplateStoragePort } from '../../../templates/application/ports/template-storage.port';

describe('GetResponsibilityTemplateHandler (PROP-015b / Admin -> Plantillas)', () => {
  let templateRepository: jest.Mocked<TemplateRepositoryPort>;
  let templateStorage: jest.Mocked<TemplateStoragePort>;

  const activeTemplateRecord: TemplateRecord = {
    id: 'tpl-1',
    organizationId: 'org-1',
    companyId: 'comp-1',
    type: 'RETURN_RESPONSIBILITY',
    name: 'Documento de Responsabilidad - Devolución VeloxRent',
    version: 2,
    status: 'ACTIVE',
    documentUrl: 'https://storage.googleapis.com/test-bucket/templates/comp-1/RETURN_RESPONSIBILITY/doc.pdf',
    documentFormat: 'pdf',
    effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    createdBy: 'uid-admin',
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    updatedBy: 'uid-admin',
  };

  beforeEach(() => {
    templateRepository = {
      create: jest.fn(),
      findById: jest.fn(),
      findActive: jest.fn(),
      activateWithVersion: jest.fn(),
      list: jest.fn(),
    };

    templateStorage = {
      generateSignedUploadUrl: jest.fn(),
      isValidGcsUrl: jest.fn(),
      generateSignedReadUrl: jest.fn(),
    };
  });

  it('plantilla activa -> respuesta con documentUrl firmada, versión, formato y content vacío', async () => {
    const deps = buildDeps({ role: 'FRONT_OFFICE' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord({ id: 'ret-1', operatingCompanyId: 'comp-1' }));
    templateRepository.findActive.mockResolvedValue(activeTemplateRecord);
    templateStorage.generateSignedReadUrl.mockResolvedValue('https://storage.googleapis.com/signed-read-url');

    const handler = new GetResponsibilityTemplateHandler(
      deps.access,
      deps.returns,
      templateRepository,
      templateStorage,
    );

    const result = await handler.execute(
      new GetResponsibilityTemplateQuery('ret-1', 'uid-1', 'comp-1', 'branch-1'),
    );

    expect(deps.returns.findById).toHaveBeenCalledWith('ret-1', TEST_SCOPE);
    expect(templateRepository.findActive).toHaveBeenCalledWith('comp-1', 'RETURN_RESPONSIBILITY', 'org-1');
    expect(templateStorage.generateSignedReadUrl).toHaveBeenCalledWith(activeTemplateRecord.documentUrl);
    expect(result).toEqual({
      type: 'RETURN_RESPONSIBILITY',
      name: 'Documento de Responsabilidad - Devolución VeloxRent',
      version: 2,
      documentUrl: 'https://storage.googleapis.com/signed-read-url',
      documentFormat: 'pdf',
      content: '',
    });
  });

  it('sin plantilla activa -> 404 NotFoundException con mensaje descriptivo', async () => {
    const deps = buildDeps({ role: 'FRONT_OFFICE' });
    deps.returns.findById.mockResolvedValue(buildReturnRecord({ id: 'ret-1', operatingCompanyId: 'comp-1' }));
    templateRepository.findActive.mockResolvedValue(null);

    const handler = new GetResponsibilityTemplateHandler(
      deps.access,
      deps.returns,
      templateRepository,
      templateStorage,
    );

    await expect(
      handler.execute(new GetResponsibilityTemplateQuery('ret-1', 'uid-1', 'comp-1', 'branch-1')),
    ).rejects.toThrow(
      new NotFoundException('No hay plantilla vigente de responsabilidad por devolución para esta empresa.'),
    );
  });

  it('devolución inexistente -> ReturnNotFoundError', async () => {
    const deps = buildDeps({ role: 'FRONT_OFFICE' });
    deps.returns.findById.mockResolvedValue(null);

    const handler = new GetResponsibilityTemplateHandler(
      deps.access,
      deps.returns,
      templateRepository,
      templateStorage,
    );

    await expect(
      handler.execute(new GetResponsibilityTemplateQuery('non-existent', 'uid-1', 'comp-1', 'branch-1')),
    ).rejects.toThrow(ReturnNotFoundError);

    expect(templateRepository.findActive).not.toHaveBeenCalled();
  });

  it('aislamiento multiempresa: consulta findActive con la empresa operativa de la devolución, otra empresa no ve la plantilla', async () => {
    const deps = buildDeps({ role: 'GERENCIA' });
    // Devolución perteneciente a comp-1
    deps.returns.findById.mockResolvedValue(buildReturnRecord({ id: 'ret-1', operatingCompanyId: 'comp-1' }));

    // Solo comp-2 tiene plantilla activa, comp-1 no la tiene
    templateRepository.findActive.mockImplementation(async (companyId: string) => {
      if (companyId === 'comp-2') {
        return { ...activeTemplateRecord, companyId: 'comp-2' };
      }
      return null;
    });

    const handler = new GetResponsibilityTemplateHandler(
      deps.access,
      deps.returns,
      templateRepository,
      templateStorage,
    );

    // Consulta para ret-1 (comp-1) debe dar 404 porque comp-1 no tiene plantilla activa, no hereda la de comp-2
    await expect(
      handler.execute(new GetResponsibilityTemplateQuery('ret-1', 'uid-1', 'comp-1', 'branch-1')),
    ).rejects.toThrow(
      new NotFoundException('No hay plantilla vigente de responsabilidad por devolución para esta empresa.'),
    );

    expect(templateRepository.findActive).toHaveBeenCalledWith('comp-1', 'RETURN_RESPONSIBILITY', 'org-1');
  });
});
