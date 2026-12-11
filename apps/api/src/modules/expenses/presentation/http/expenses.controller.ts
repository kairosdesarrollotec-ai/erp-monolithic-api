import {
  Body,
  Controller,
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
import { parseVersionIfMatch } from '../../../../common/http/etag';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { CreateExpenseHandler } from '../../application/commands/create-expense.handler';
import { CreateExpenseCommand } from '../../application/commands/create-expense.command';
import { RequestExpenseVoucherUploadUrlHandler } from '../../application/commands/request-expense-voucher-upload-url.handler';
import { RequestExpenseVoucherUploadUrlCommand } from '../../application/commands/request-expense-voucher-upload-url.command';
import { UpdateExpenseHandler } from '../../application/commands/update-expense.handler';
import { UpdateExpenseCommand } from '../../application/commands/update-expense.command';
import { VoidExpenseHandler } from '../../application/commands/void-expense.handler';
import { VoidExpenseCommand } from '../../application/commands/void-expense.command';
import { GetExpenseHandler } from '../../application/queries/get-expense.handler';
import { GetExpenseQuery } from '../../application/queries/get-expense.query';
import { ListExpensesHandler } from '../../application/queries/list-expenses.handler';
import { ListExpensesQuery } from '../../application/queries/list-expenses.query';
import { ExpenseVoucherStoragePort } from '../../application/ports/expense-voucher-storage.port';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { VoidExpenseDto } from './dto/void-expense.dto';
import { ListExpensesQueryDto } from './dto/list-expenses-query.dto';
import { RequestExpenseVoucherUploadUrlDto } from './dto/request-expense-voucher-upload-url.dto';
import { ExpenseResponse } from './dto/expense.response';
import { ExpenseListResponse } from './dto/expense-list.response';
import { ExpenseVoucherUploadUrlResponse } from './dto/expense-voucher-upload-url.response';
import { toExpenseResponse } from './expenses.mapper';
import { RegisteredByAuditService } from '../../../audit/application/services/registered-by-audit.service';

@Controller('expenses')
@UseGuards(FirebaseAuthGuard)
export class ExpensesController {
  constructor(
    private readonly createExpenseHandler: CreateExpenseHandler,
    private readonly requestVoucherUploadUrlHandler: RequestExpenseVoucherUploadUrlHandler,
    private readonly updateExpenseHandler: UpdateExpenseHandler,
    private readonly voidExpenseHandler: VoidExpenseHandler,
    private readonly getExpenseHandler: GetExpenseHandler,
    private readonly listExpensesHandler: ListExpensesHandler,
    private readonly voucherStorage: ExpenseVoucherStoragePort,
    @Optional() private readonly registeredByAudit?: RegisteredByAuditService,
  ) {}

  @Post('vouchers/upload-url')
  @HttpCode(201)
  @UseInterceptors(IdempotencyInterceptor)
  async requestVoucherUploadUrl(
    @Req() req: AuthenticatedRequest,
    @Body() dto: RequestExpenseVoucherUploadUrlDto,
  ): Promise<ExpenseVoucherUploadUrlResponse> {
    const session = await this.requestVoucherUploadUrlHandler.execute(
      new RequestExpenseVoucherUploadUrlCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        dto.contentType,
        dto.fileName,
        dto.sizeBytes,
      ),
    );

    return {
      documentId: session.documentId,
      uploadUrl: session.uploadUrl,
      expiresAt: session.expiresAt.toISOString(),
      headers: session.headers,
    };
  }

  @Get()
  async listExpenses(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListExpensesQueryDto,
  ): Promise<ExpenseListResponse> {
    const result = await this.listExpensesHandler.execute(
      new ListExpensesQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.dateFrom,
        query.dateTo,
        query.categoryId,
        query.vehicleId,
        query.status,
        query.limit,
        query.offset,
      ),
    );

    const firstBranch = query.branchId ?? result.items[0]?.branchId;
    const canViewActors =
      this.registeredByAudit && firstBranch
        ? await this.registeredByAudit.canViewActors({
            firebaseUid: req.firebaseUid!,
            companyId: query.companyId,
            branchId: firstBranch,
          })
        : false;
    const allActorUids = result.items.flatMap((r) => [r.createdBy, r.updatedBy, r.voidedBy]);
    const actorsMap = this.registeredByAudit
      ? await this.registeredByAudit.resolveActors(allActorUids, query.companyId)
      : undefined;

    const items = await Promise.all(
      result.items.map(async (record) => {
        const voucherUrl = await this.voucherStorage.generateSignedReadUrl({
          companyId: record.operatingCompanyId,
          voucherDocumentId: record.voucherDocumentId,
          fileType: record.voucherFileType,
        });
        return {
          ...toExpenseResponse(record, voucherUrl, actorsMap),
          ...(canViewActors && this.registeredByAudit
            ? this.registeredByAudit.format({
                createdBy: record.createdBy,
                createdByName: record.createdByName,
                createdAt: record.createdAt,
                actorsMap,
              })
            : {}),
        };
      }),
    );

    return {
      items,
      total: result.total,
      totalActiveAmount: result.totalActiveAmount,
      limit: result.limit,
      offset: result.offset,
    };
  }

  @Post()
  @HttpCode(201)
  @UseInterceptors(IdempotencyInterceptor)
  async createExpense(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateExpenseDto,
  ): Promise<ExpenseResponse> {
    const created = await this.createExpenseHandler.execute(
      new CreateExpenseCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.branchId,
        dto.categoryId,
        dto.amount,
        dto.currency || 'PEN',
        dto.expenseDate,
        dto.description,
        dto.voucherDocumentId,
        dto.provider,
        dto.paymentMethod,
        dto.operationNumber,
        dto.vehicleId,
        dto.voucherFileType,
        req.displayName,
        req.email,
      ),
    );

    const voucherUrl = await this.voucherStorage.generateSignedReadUrl({
      companyId: created.operatingCompanyId,
      voucherDocumentId: created.voucherDocumentId,
      fileType: created.voucherFileType,
    });

    const actorsMap = this.registeredByAudit
      ? await this.registeredByAudit.resolveActors(
          [created.createdBy, created.updatedBy, created.voidedBy],
          created.operatingCompanyId,
        )
      : undefined;

    return toExpenseResponse(created, voucherUrl, actorsMap);
  }

  @Get(':id')
  async getExpense(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ExpenseResponse> {
    const found = await this.getExpenseHandler.execute(
      new GetExpenseQuery(req.firebaseUid!, id),
    );

    res.setHeader('ETag', `"${found.version}"`);

    const voucherUrl = await this.voucherStorage.generateSignedReadUrl({
      companyId: found.operatingCompanyId,
      voucherDocumentId: found.voucherDocumentId,
      fileType: found.voucherFileType,
    });
    const canViewActors = this.registeredByAudit
      ? await this.registeredByAudit.canViewActors({
          firebaseUid: req.firebaseUid!,
          companyId: found.operatingCompanyId,
          branchId: found.branchId,
        })
      : false;
    const actorsMap = this.registeredByAudit
      ? await this.registeredByAudit.resolveActors(
          [found.createdBy, found.updatedBy, found.voidedBy],
          found.operatingCompanyId,
        )
      : undefined;

    return {
      ...toExpenseResponse(found, voucherUrl, actorsMap),
      ...(canViewActors && this.registeredByAudit
        ? this.registeredByAudit.format({
            createdBy: found.createdBy,
            createdByName: found.createdByName,
            createdAt: found.createdAt,
            actorsMap,
          })
        : {}),
    };
  }

  @Patch(':id')
  @HttpCode(200)
  async updateExpense(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string,
    @Body() dto: UpdateExpenseDto,
  ): Promise<ExpenseResponse> {
    const version = parseVersionIfMatch(ifMatch);
    const existing = await this.getExpenseHandler.execute(
      new GetExpenseQuery(req.firebaseUid!, id),
    );

    const updated = await this.updateExpenseHandler.execute(
      new UpdateExpenseCommand(
        req.firebaseUid!,
        id,
        existing.operatingCompanyId,
        version,
        dto.description,
        dto.provider,
        dto.paymentMethod,
        dto.operationNumber,
        req.displayName,
        req.email,
      ),
    );

    const voucherUrl = await this.voucherStorage.generateSignedReadUrl({
      companyId: updated.operatingCompanyId,
      voucherDocumentId: updated.voucherDocumentId,
      fileType: updated.voucherFileType,
    });

    const actorsMap = this.registeredByAudit
      ? await this.registeredByAudit.resolveActors(
          [updated.createdBy, updated.updatedBy, updated.voidedBy],
          updated.operatingCompanyId,
        )
      : undefined;

    return toExpenseResponse(updated, voucherUrl, actorsMap);
  }

  @Post(':id/commands/void')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  async voidExpense(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') ifMatch: string,
    @Body() dto: VoidExpenseDto,
  ): Promise<ExpenseResponse> {
    const version = parseVersionIfMatch(ifMatch);
    const existing = await this.getExpenseHandler.execute(
      new GetExpenseQuery(req.firebaseUid!, id),
    );

    const voided = await this.voidExpenseHandler.execute(
      new VoidExpenseCommand(
        req.firebaseUid!,
        id,
        existing.operatingCompanyId,
        version,
        dto.reason,
        req.displayName,
        req.email,
      ),
    );

    const voucherUrl = await this.voucherStorage.generateSignedReadUrl({
      companyId: voided.operatingCompanyId,
      voucherDocumentId: voided.voucherDocumentId,
      fileType: voided.voucherFileType,
    });

    const actorsMap = this.registeredByAudit
      ? await this.registeredByAudit.resolveActors(
          [voided.createdBy, voided.updatedBy, voided.voidedBy],
          voided.operatingCompanyId,
        )
      : undefined;

    return toExpenseResponse(voided, voucherUrl, actorsMap);
  }
}
