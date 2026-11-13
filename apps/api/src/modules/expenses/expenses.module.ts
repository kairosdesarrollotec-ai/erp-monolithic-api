import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { OutboxModule } from '../outbox/outbox.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { ExpensesController } from './presentation/http/expenses.controller';
import { ExpenseCategoriesController } from './presentation/http/expense-categories.controller';
import { ExpenseAccessService } from './application/services/expense-access.service';
import { CreateExpenseHandler } from './application/commands/create-expense.handler';
import { RequestExpenseVoucherUploadUrlHandler } from './application/commands/request-expense-voucher-upload-url.handler';
import { UpdateExpenseHandler } from './application/commands/update-expense.handler';
import { VoidExpenseHandler } from './application/commands/void-expense.handler';
import { CreateExpenseCategoryHandler } from './application/commands/create-expense-category.handler';
import { UpdateExpenseCategoryHandler } from './application/commands/update-expense-category.handler';
import { GetExpenseHandler } from './application/queries/get-expense.handler';
import { ListExpensesHandler } from './application/queries/list-expenses.handler';
import { ListExpenseCategoriesHandler } from './application/queries/list-expense-categories.handler';
import { ExpenseRepositoryPort } from './application/ports/expense-repository.port';
import { ExpenseCategoryRepositoryPort } from './application/ports/expense-category-repository.port';
import { ExpenseVoucherStoragePort } from './application/ports/expense-voucher-storage.port';
import { PrismaExpenseRepository } from './infrastructure/persistence/prisma-expense.repository';
import { PrismaExpenseCategoryRepository } from './infrastructure/persistence/prisma-expense-category.repository';
import { GcsExpenseVoucherService } from './infrastructure/storage/gcs-expense-voucher.service';

/**
 * Duodécima tanda: Bloque G (Gastos e informe financiero).
 * Registra gastos operativos con comprobante/voucher obligatorio, exige selección de vehículo
 * para categorías de mantenimiento y permite anulación auditada con motivo (BR-GAS-001..011).
 */
@Module({
  imports: [UsersModule, AuditModule, OutboxModule, AuthorizationModule],
  controllers: [ExpensesController, ExpenseCategoriesController],
  providers: [
    ExpenseAccessService,
    RequestExpenseVoucherUploadUrlHandler,
    CreateExpenseHandler,
    UpdateExpenseHandler,
    VoidExpenseHandler,
    CreateExpenseCategoryHandler,
    UpdateExpenseCategoryHandler,
    GetExpenseHandler,
    ListExpensesHandler,
    ListExpenseCategoriesHandler,
    { provide: ExpenseRepositoryPort, useClass: PrismaExpenseRepository },
    { provide: ExpenseCategoryRepositoryPort, useClass: PrismaExpenseCategoryRepository },
    { provide: ExpenseVoucherStoragePort, useClass: GcsExpenseVoucherService },
  ],
  exports: [
    ExpenseAccessService,
    ExpenseRepositoryPort,
    ExpenseCategoryRepositoryPort,
    ExpenseVoucherStoragePort,
  ],
})
export class ExpensesModule {}
