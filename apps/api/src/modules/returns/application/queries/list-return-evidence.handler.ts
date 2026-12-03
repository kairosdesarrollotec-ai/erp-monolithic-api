import { Injectable } from '@nestjs/common';
import { ReturnEvidenceRecord, ReturnRepositoryPort } from '../ports/return-repository.port';
import { ReturnEvidenceStoragePort } from '../ports/return-evidence-storage.port';
import { ReturnAccessService } from '../services/return-access.service';
import { ReturnNotFoundError } from '../../domain/return-errors';
import { ListReturnEvidenceQuery } from './list-return-evidence.query';
import { isGsUri } from '../../../../common/storage/gcs-url.helper';
import { normalizeEvidenceZone } from '../../../../common/domain/checklist-evidence';

@Injectable()
export class ListReturnEvidenceHandler {
  constructor(
    private readonly access: ReturnAccessService,
    private readonly returns: ReturnRepositoryPort,
    private readonly storage: ReturnEvidenceStoragePort,
  ) {}

  async execute(query: ListReturnEvidenceQuery): Promise<ReturnEvidenceRecord[]> {
    const { scope } = await this.access.authorize(query, 'READ');
    const found = await this.returns.findById(query.returnId, scope);
    if (!found) {
      throw new ReturnNotFoundError(query.returnId);
    }
    const items = await this.returns.listEvidences(query.returnId, scope);
    return Promise.all(
      items.map(async (item) => {
        const signed = await this.storage.signReadUrl(item.objectUrl);
        return {
          ...item,
          zone: normalizeEvidenceZone(item.zone),
          objectUrl: isGsUri(signed) ? '' : signed,
        };
      }),
    );
  }
}
