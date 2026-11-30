import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RecordLoginAttemptHandler } from '../../application/commands/record-login-attempt.handler';
import { RecordLoginAttemptCommand } from '../../application/commands/record-login-attempt.command';
import { RecordLoginAttemptDto } from './dto/record-login-attempt.dto';
import { Public } from '../../../../common/decorators/public.decorator';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { GetEntityTimelineHandler } from '../../application/queries/get-entity-timeline.handler';
import { GetUserActivityHandler } from '../../application/queries/get-user-activity.handler';
import { EntityTimelineQueryDto } from './dto/entity-timeline-query.dto';
import { UserActivityQueryDto } from './dto/user-activity-query.dto';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { PrismaService } from '../../../../common/persistence/prisma.service';

@Controller('audit')
export class AuditController {
  constructor(
    private readonly recordLoginAttempt: RecordLoginAttemptHandler,
    private readonly timelineHandler: GetEntityTimelineHandler,
    private readonly userActivityHandler: GetUserActivityHandler,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Post('login-attempts')
  @HttpCode(204)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async recordLogin(@Body() dto: RecordLoginAttemptDto): Promise<void> {
    await this.recordLoginAttempt.execute(
      new RecordLoginAttemptCommand(dto.email, dto.outcome, dto.reason ?? null),
    );
  }

  @Get('timeline/:entityType/:entityId')
  @UseGuards(FirebaseAuthGuard)
  async getTimeline(
    @Req() req: AuthenticatedRequest,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
    @Query() query: EntityTimelineQueryDto,
  ) {
    if (!['inquiry', 'reservation', 'rental', 'return'].includes(entityType)) {
      throw new BadRequestException('entityType debe ser inquiry, reservation, rental o return');
    }

    const { organizationId, companyId, branchId, roleId } = await this.resolveContext(req, query.companyId, query.branchId);

    return this.timelineHandler.execute({
      organizationId,
      companyId,
      branchId,
      firebaseUid: req.firebaseUid!,
      roleId,
      entityType: entityType as 'inquiry' | 'reservation' | 'rental' | 'return',
      entityId,
      limit: query.limit,
      offset: query.offset,
    });
  }

  @Get('user-activity')
  @UseGuards(FirebaseAuthGuard)
  async getUserActivity(
    @Req() req: AuthenticatedRequest,
    @Query() query: UserActivityQueryDto,
  ) {
    const { organizationId, companyId, branchId, roleId } = await this.resolveContext(req, query.companyId, query.branchId);

    return this.userActivityHandler.execute({
      organizationId,
      companyId,
      branchId: query.branchId || branchId,
      roleId,
      firebaseUid: req.firebaseUid!,
      userId: query.userId,
      from: query.from,
      to: query.to,
      limit: query.limit,
      offset: query.offset,
    });
  }

  private async resolveContext(req: AuthenticatedRequest, queryCompanyId?: string, queryBranchId?: string) {
    if (queryCompanyId && queryBranchId) {
      const ctx = await this.workContext.authorize({
        firebaseUid: req.firebaseUid!,
        companyId: queryCompanyId,
        branchId: queryBranchId,
      });
      return { organizationId: ctx.organizationId, companyId: ctx.companyId, branchId: ctx.branchId, roleId: ctx.roleId };
    }

    const assignment = await this.prisma.userCompanyAssignment.findFirst({
      where: {
        firebaseUid: req.firebaseUid!,
        active: true,
        ...(queryCompanyId ? { companyId: queryCompanyId } : {}),
      },
      select: { organizationId: true, companyId: true, branchId: true, roleId: true },
    });

    if (!assignment) {
      throw new BadRequestException('No se pudo determinar el contexto de trabajo del usuario.');
    }

    return {
      organizationId: assignment.organizationId,
      companyId: assignment.companyId,
      branchId: queryBranchId || assignment.branchId,
      roleId: assignment.roleId,
    };
  }
}
