import { Injectable, NotFoundException } from '@nestjs/common';
import { RentalEvidenceRecord, RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { RentalEvidenceStoragePort } from '../ports/rental-evidence-storage.port';
import { ListRentalEvidenceQuery } from './list-rental-evidence.query';
import { RentalRepositoryPort } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { isGsUri } from '../../../../common/storage/gcs-url.helper';
import { normalizeEvidenceZone } from '../../../../common/domain/checklist-evidence';

@Injectable()
export class ListRentalEvidenceHandler {
  constructor(
    private readonly evidence: RentalEvidenceRepositoryPort,
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly storage: RentalEvidenceStoragePort,
  ) {}

  async execute(query: ListRentalEvidenceQuery): Promise<RentalEvidenceRecord[]> {
    const context = await this.workContext.authorize({
      firebaseUid: query.firebaseUid,
      companyId: query.companyId,
      branchId: query.branchId,
    });

    const canUpload = await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'RENTAL', 'UPLOAD_EVIDENCE', { companyId: context.companyId, branchId: context.branchId });
    const canReadRental = await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'RENTAL', 'READ', { companyId: context.companyId, branchId: context.branchId });
    const canReadReturn = await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'RETURN', 'READ', { companyId: context.companyId, branchId: context.branchId });
    if (!canUpload && !canReadRental && !canReadReturn) {
      await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'READ', { companyId: context.companyId, branchId: context.branchId });
    }

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: query.companyId,
      branchId: query.branchId,
    };

    const rental = await this.rentals.findById(query.rentalId, scope);
    if (!rental) {
      throw new NotFoundException('Alquiler no encontrado.');
    }

    const items = await this.evidence.list(query.rentalId, scope);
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
