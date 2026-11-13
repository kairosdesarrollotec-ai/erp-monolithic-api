import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import { AuthenticatedRequest, FirebaseAuthGuard } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { CreateExpenseCategoryHandler } from '../../application/commands/create-expense-category.handler';
import { CreateExpenseCategoryCommand } from '../../application/commands/create-expense-category.command';
import { UpdateExpenseCategoryHandler } from '../../application/commands/update-expense-category.handler';
import { UpdateExpenseCategoryCommand } from '../../application/commands/update-expense-category.command';
import { ListExpenseCategoriesHandler } from '../../application/queries/list-expense-categories.handler';
import { ListExpenseCategoriesQuery } from '../../application/queries/list-expense-categories.query';
import { CreateExpenseCategoryDto } from './dto/create-expense-category.dto';
import { UpdateExpenseCategoryDto } from './dto/update-expense-category.dto';
import { ListExpenseCategoriesQueryDto } from './dto/list-expense-categories-query.dto';
import { ExpenseCategoryResponse } from './dto/expense-category.response';
import { toExpenseCategoryResponse } from './expenses.mapper';

@Controller('expense-categories')
@UseGuards(FirebaseAuthGuard)
export class ExpenseCategoriesController {
  constructor(
    private readonly createCategoryHandler: CreateExpenseCategoryHandler,
    private readonly updateCategoryHandler: UpdateExpenseCategoryHandler,
    private readonly listCategoriesHandler: ListExpenseCategoriesHandler,
  ) {}

  @Get()
  async listExpenseCategories(
    @Req() req: AuthenticatedRequest,
    @Query() query: ListExpenseCategoriesQueryDto,
  ): Promise<ExpenseCategoryResponse[]> {
    const records = await this.listCategoriesHandler.execute(
      new ListExpenseCategoriesQuery(
        req.firebaseUid!,
        query.companyId,
        query.active,
        query.group,
      ),
    );
    return records.map(toExpenseCategoryResponse);
  }

  @Post()
  @HttpCode(201)
  @UseInterceptors(IdempotencyInterceptor)
  async createExpenseCategory(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateExpenseCategoryDto,
  ): Promise<ExpenseCategoryResponse> {
    const created = await this.createCategoryHandler.execute(
      new CreateExpenseCategoryCommand(
        req.firebaseUid!,
        dto.companyId,
        dto.code,
        dto.name,
        dto.group,
        dto.requiresVehicle ?? false,
      ),
    );
    return toExpenseCategoryResponse(created);
  }

  @Patch(':id')
  @HttpCode(200)
  async updateExpenseCategory(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseCategoryDto,
  ): Promise<ExpenseCategoryResponse> {
    const updated = await this.updateCategoryHandler.execute(
      new UpdateExpenseCategoryCommand(
        req.firebaseUid!,
        id,
        undefined,
        dto.name,
        dto.requiresVehicle,
        dto.active,
      ),
    );
    return toExpenseCategoryResponse(updated);
  }
}
