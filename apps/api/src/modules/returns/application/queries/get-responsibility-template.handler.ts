import { Injectable, NotFoundException } from '@nestjs/common';
import { ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnAccessService } from '../services/return-access.service';
import { ReturnNotFoundError } from '../../domain/return-errors';
import { GetResponsibilityTemplateQuery } from './get-responsibility-template.query';
import { TemplateRepositoryPort } from '../../../templates/application/ports/template-repository.port';
import { TemplateStoragePort } from '../../../templates/application/ports/template-storage.port';
import { ResponsibilityTemplateSnapshot } from '../../presentation/http/dto/responsibility-template.response';

/**
 * PROP-015b — obtiene la plantilla activa de documento de responsabilidad
 * para el contexto de una devolución específica (BR-DEV-009) desde el
 * catálogo unificado de Admin -> Plantillas (módulo templates).
 */
@Injectable()
export class GetResponsibilityTemplateHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    private readonly templateRepository: TemplateRepositoryPort,
    private readonly templateStorage: TemplateStoragePort,
  ) {}

  async execute(query: GetResponsibilityTemplateQuery): Promise<ResponsibilityTemplateSnapshot> {
    const { context, scope } = await this.access.authorize(query, 'READ');

    const returnRecord = await this.returns.findById(query.returnId, scope);
    if (!returnRecord) {
      throw new ReturnNotFoundError(query.returnId);
    }

    const template = await this.templateRepository.findActive(
      returnRecord.operatingCompanyId,
      'RETURN_RESPONSIBILITY',
      context.organizationId,
    );
    if (!template) {
      throw new NotFoundException('No hay plantilla vigente de responsabilidad por devolución para esta empresa.');
    }

    let documentUrl = template.documentUrl;
    if (documentUrl) {
      documentUrl = await this.templateStorage.generateSignedReadUrl(documentUrl);
    }

    return {
      type: template.type,
      name: template.name,
      version: template.version ?? 1,
      documentUrl: documentUrl ?? null,
      documentFormat: template.documentFormat ?? null,
      content: '',
    };
  }
}
