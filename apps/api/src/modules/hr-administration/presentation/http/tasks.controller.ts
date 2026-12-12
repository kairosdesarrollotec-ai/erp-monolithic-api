import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { UserActorNameResolverService } from '../../../audit/application/services/user-actor-name-resolver.service';
import { parseVersionIfMatch } from '../../../../common/http/etag';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import { CreateTaskHandler } from '../../application/commands/create-task.handler';
import { CreateTaskCommand } from '../../application/commands/create-task.command';
import { CompleteTaskStepHandler } from '../../application/commands/complete-task-step.handler';
import { CompleteTaskStepCommand } from '../../application/commands/complete-task-step.command';
import { EditTaskHandler } from '../../application/commands/edit-task.handler';
import { EditTaskCommand } from '../../application/commands/edit-task.command';
import { DeleteTaskHandler } from '../../application/commands/delete-task.handler';
import { DeleteTaskCommand } from '../../application/commands/delete-task.command';
import { ListTasksHandler } from '../../application/queries/list-tasks.handler';
import { ListTasksQuery } from '../../application/queries/list-tasks.query';
import { GetTaskHandler } from '../../application/queries/get-task.handler';
import { GetTaskQuery } from '../../application/queries/get-task.query';
import { CreateTaskDto } from './dto/create-task.dto';
import { EditTaskDto } from './dto/edit-task.dto';
import { CompleteTaskStepDto } from './dto/complete-task-step.dto';
import { ListTasksQueryDto } from './dto/list-tasks-query.dto';
import { EmployeeTaskResponse, toTaskResponse } from './dto/task.response';

@Controller()
@UseGuards(FirebaseAuthGuard)
export class TasksController {
  constructor(
    private readonly createTask: CreateTaskHandler,
    private readonly completeStep: CompleteTaskStepHandler,
    private readonly editTask: EditTaskHandler,
    private readonly deleteTask: DeleteTaskHandler,
    private readonly listTasks: ListTasksHandler,
    private readonly getTask: GetTaskHandler,
    @Optional() private readonly actorNameResolver?: UserActorNameResolverService,
  ) {}

  private async resolveTaskActors(
    tasks: ReadonlyArray<{ createdBy: string; steps: ReadonlyArray<{ doneBy: string | null }> }>,
    companyId: string,
  ) {
    if (!this.actorNameResolver) return undefined;
    const uids = tasks.flatMap((t) => [t.createdBy, ...t.steps.map((s) => s.doneBy)]);
    if (!uids.some(Boolean)) return undefined;
    return this.actorNameResolver.resolveActors(uids, companyId);
  }

  @Post('employees/:id/tasks')
  @HttpCode(201)
  @UseInterceptors(IdempotencyInterceptor)
  async create(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) employeeId: string,
    @Body() dto: CreateTaskDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<EmployeeTaskResponse> {
    const created = await this.createTask.execute(
      new CreateTaskCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        employeeId,
        dto.title,
        dto.steps,
        dto.dueDateLima,
      ),
    );
    res.setHeader('ETag', `"${created.version}"`);
    const actorsMap = await this.resolveTaskActors([created], dto.companyId);
    return toTaskResponse(created, actorsMap);
  }

  @Get('employees/:id/tasks')
  async listForEmployee(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) employeeId: string,
    @Query() query: ListTasksQueryDto,
  ): Promise<EmployeeTaskResponse[]> {
    const isOverdue = query.overdue !== undefined ? query.overdue === 'true' : undefined;
    const tasks = await this.listTasks.execute(
      new ListTasksQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        employeeId,
        query.status,
        isOverdue,
      ),
    );
    const actorsMap = await this.resolveTaskActors(tasks, query.companyId);
    return tasks.map((task) => toTaskResponse(task, actorsMap));
  }

  @Get('tasks')
  async listTeam(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListTasksQueryDto,
  ): Promise<EmployeeTaskResponse[]> {
    const isOverdue = query.overdue !== undefined ? query.overdue === 'true' : undefined;
    const tasks = await this.listTasks.execute(
      new ListTasksQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.employeeId,
        query.status,
        isOverdue,
      ),
    );
    const actorsMap = await this.resolveTaskActors(tasks, query.companyId);
    return tasks.map((task) => toTaskResponse(task, actorsMap));
  }

  @Get('tasks/:id')
  async getById(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<EmployeeTaskResponse> {
    const task = await this.getTask.execute(
      new GetTaskQuery(id, req.firebaseUid!, companyId, branchId),
    );
    res.setHeader('ETag', `"${task.version}"`);
    const actorsMap = await this.resolveTaskActors([task], companyId);
    return toTaskResponse(task, actorsMap);
  }

  @Post('tasks/:id/steps/:stepId/commands/complete')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async complete(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() dto: CompleteTaskStepDto,
    @Headers('if-match') ifMatch?: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<EmployeeTaskResponse> {
    const expectedVersion = ifMatch ? parseVersionIfMatch(ifMatch) : undefined;
    const updated = await this.completeStep.execute(
      new CompleteTaskStepCommand(
        id,
        stepId,
        dto.done !== false, // default true
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        expectedVersion,
      ),
    );
    res?.setHeader('ETag', `"${updated.version}"`);
    const actorsMap = await this.resolveTaskActors([updated], dto.companyId);
    return toTaskResponse(updated, actorsMap);
  }

  @Patch('tasks/:id')
  @HttpCode(200)
  async edit(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditTaskDto,
    @Headers('if-match') ifMatch: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<EmployeeTaskResponse> {
    const expectedVersion = parseVersionIfMatch(ifMatch);
    const updated = await this.editTask.execute(
      new EditTaskCommand(
        id,
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        expectedVersion,
        dto.title,
        dto.dueDateLima,
        dto.stepsToAdd,
        dto.stepsToRemove,
        dto.stepsToUpdate,
      ),
    );
    res.setHeader('ETag', `"${updated.version}"`);
    const actorsMap = await this.resolveTaskActors([updated], dto.companyId);
    return toTaskResponse(updated, actorsMap);
  }

  @Delete('tasks/:id')
  @HttpCode(204)
  async delete(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('companyId', ParseUUIDPipe) companyId: string,
    @Query('branchId', ParseUUIDPipe) branchId: string,
    @Headers('if-match') ifMatch?: string,
  ): Promise<void> {
    const expectedVersion = ifMatch ? parseVersionIfMatch(ifMatch) : undefined;
    await this.deleteTask.execute(
      new DeleteTaskCommand(id, req.firebaseUid!, companyId, branchId, expectedVersion),
    );
  }
}
