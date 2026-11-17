import { Injectable } from '@nestjs/common';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import { HrAreaRepositoryPort, type HrAreaAdminView } from '../ports/hr-area-repository.port';
import { HrAreaFunctionsTooLongError, HrAreaNotFoundError } from '../../domain/hr-administration-errors';
import { HR_AREA_PERMANENT_FUNCTIONS_MAX_LENGTH, areaCodeFromText } from '../../domain/hr-area-rules';
import { UpdateHrAreaFunctionsCommand } from './update-hr-area-functions.command';

/**
 * REQ-VR-14 (BR-REC-PROP-01, BR-REC-PROP-03, BR-REC-PROP-04):
 * Edita las funciones permanentes de un área del catálogo de RR.HH. (máximo 2000 caracteres).
 * Exige el permiso HR_ADMINISTRATION.MANAGE_AREA_FUNCTIONS (solo Gerencia por defecto en ADM-02) y audita
 * HR_AREA_FUNCTIONS_UPDATED en la misma transacción.
 */
@Injectable()
export class UpdateHrAreaFunctionsHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly areas: HrAreaRepositoryPort,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(command: UpdateHrAreaFunctionsCommand): Promise<HrAreaAdminView> {
    const { scope } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'MANAGE_AREA_FUNCTIONS',
    );
    const code = areaCodeFromText(command.code);
    const trimmed = command.permanentFunctions?.trim() ?? '';
    const normalized = trimmed.length > 0 ? trimmed : null;
    if (normalized !== null && normalized.length > HR_AREA_PERMANENT_FUNCTIONS_MAX_LENGTH) {
      throw new HrAreaFunctionsTooLongError();
    }

    return this.transactionManager.run(async (tx) => {
      const area = await this.areas.findByCode(scope.operatingCompanyId, code, tx);
      if (!area) throw new HrAreaNotFoundError(command.code);
      const updated = await this.areas.updatePermanentFunctions(scope.operatingCompanyId, code, normalized, tx);
      await this.auditRepository.recordHrAdministrationEvent(
        {
          organizationId: scope.organizationId,
          actorUserId: command.firebaseUid,
          entityType: 'hr_area',
          entityId: `${scope.operatingCompanyId}:${code}`,
          action: 'HR_AREA_FUNCTIONS_UPDATED',
          changes: {
            code,
            name: area.name,
            companyId: scope.operatingCompanyId,
            previousFunctions: area.permanentFunctions,
            newFunctions: normalized,
          },
        },
        tx,
      );
      return updated;
    });
  }
}
