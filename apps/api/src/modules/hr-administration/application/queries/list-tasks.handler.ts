import { Injectable } from '@nestjs/common';
import { EmployeeRepositoryPort } from '../ports/employee-repository.port';
import { TaskRecord, TaskRepositoryPort } from '../ports/task-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import { TaskCannotAccessOthersError } from '../../domain/task-errors';
import { ListTasksQuery } from './list-tasks.query';

@Injectable()
export class ListTasksHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly tasks: TaskRepositoryPort,
    private readonly employees: EmployeeRepositoryPort,
  ) {}

  async execute(query: ListTasksQuery): Promise<TaskRecord[]> {
    const context = await this.access.authorizeWorkContext(query);
    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
    };

    const canViewTeam = await this.access.isActionAllowed(context, 'VIEW_TEAM_TASKS');

    let targetEmployeeId = query.employeeId;

    if (!canViewTeam) {
      await this.access.authorize(query, 'VIEW_OWN_TASKS');
      const ownEmployee = await this.employees.findByFirebaseUid(scope.operatingCompanyId, query.firebaseUid);
      if (!ownEmployee) {
        return [];
      }
      if (query.employeeId && query.employeeId !== ownEmployee.id) {
        throw new TaskCannotAccessOthersError();
      }
      targetEmployeeId = ownEmployee.id;
    }

    return this.tasks.list({
      ...scope,
      employeeId: targetEmployeeId,
      status: query.status,
      overdue: query.overdue,
    });
  }
}
