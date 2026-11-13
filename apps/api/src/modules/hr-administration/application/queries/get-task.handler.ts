import { Injectable } from '@nestjs/common';
import { EmployeeRepositoryPort } from '../ports/employee-repository.port';
import { TaskRecord, TaskRepositoryPort } from '../ports/task-repository.port';
import { HrAdministrationAccessService } from '../services/hr-administration-access.service';
import { TaskCannotAccessOthersError, TaskNotFoundError } from '../../domain/task-errors';
import { GetTaskQuery } from './get-task.query';

@Injectable()
export class GetTaskHandler {
  constructor(
    private readonly access: HrAdministrationAccessService,
    private readonly tasks: TaskRepositoryPort,
    private readonly employees: EmployeeRepositoryPort,
  ) {}

  async execute(query: GetTaskQuery): Promise<TaskRecord> {
    const context = await this.access.authorizeWorkContext(query);
    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
      branchId: context.branchId,
    };

    const task = await this.tasks.findById(query.id, scope);
    if (!task) {
      throw new TaskNotFoundError(query.id);
    }

    const canViewTeam = await this.access.isActionAllowed(context, 'VIEW_TEAM_TASKS');
    if (!canViewTeam) {
      await this.access.authorize(query, 'VIEW_OWN_TASKS');
      const ownEmployee = await this.employees.findByFirebaseUid(scope.operatingCompanyId, query.firebaseUid);
      if (!ownEmployee || ownEmployee.id !== task.employeeId) {
        throw new TaskCannotAccessOthersError();
      }
    }

    return task;
  }
}
