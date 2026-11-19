import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';
import { localDevStorageDir } from '../../src/common/storage/local-dev-storage';
import { ensureSystemRoles } from '../../src/modules/admin/infrastructure/persistence/system-roles-seeder';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { ClockPort } from '../../src/common/application/ports/clock.port';
import { PrismaAuditEventRepository } from '../../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { PrismaOutboxEventRepository } from '../../src/modules/outbox/infrastructure/persistence/prisma-outbox-event.repository';
import { MatrixAuthorizationService } from '../../src/modules/authorization/matrix-authorization.service';
import { PrismaRolePermissionMatrixRepository } from '../../src/modules/admin/infrastructure/persistence/prisma-role-permission-matrix.repository';
import { WorkContextAuthorizationService } from '../../src/modules/users/application/services/work-context-authorization.service';
import { PrismaExpenseRepository } from '../../src/modules/expenses/infrastructure/persistence/prisma-expense.repository';
import { PrismaExpenseCategoryRepository } from '../../src/modules/expenses/infrastructure/persistence/prisma-expense-category.repository';
import { GcsExpenseVoucherService } from '../../src/modules/expenses/infrastructure/storage/gcs-expense-voucher.service';
import { ExpenseAccessService } from '../../src/modules/expenses/application/services/expense-access.service';
import { CreateExpenseHandler } from '../../src/modules/expenses/application/commands/create-expense.handler';
import { RequestExpenseVoucherUploadUrlHandler } from '../../src/modules/expenses/application/commands/request-expense-voucher-upload-url.handler';
import { UpdateExpenseHandler } from '../../src/modules/expenses/application/commands/update-expense.handler';
import { VoidExpenseHandler } from '../../src/modules/expenses/application/commands/void-expense.handler';
import { CreateExpenseCategoryHandler } from '../../src/modules/expenses/application/commands/create-expense-category.handler';
import { UpdateExpenseCategoryHandler } from '../../src/modules/expenses/application/commands/update-expense-category.handler';
import { GetExpenseHandler } from '../../src/modules/expenses/application/queries/get-expense.handler';
import { ListExpensesHandler } from '../../src/modules/expenses/application/queries/list-expenses.handler';
import { ListExpenseCategoriesHandler } from '../../src/modules/expenses/application/queries/list-expense-categories.handler';
import { GetFinancialKpisHandler } from '../../src/modules/reporting/application/queries/get-financial-kpis.handler';
import { FinancialExpensesAggregatorService } from '../../src/modules/reporting/application/services/financial-expenses-aggregator.service';
import { FinancialRevenueAggregatorService } from '../../src/modules/reporting/application/services/financial-revenue-aggregator.service';

export class ControllableClock extends ClockPort {
  constructor(private current: Date) {
    super();
  }
  set(d: Date) {
    this.current = d;
  }
  now(): Date {
    return new Date(this.current);
  }
}

export interface ExpensesHandlersStack {
  createExpense: CreateExpenseHandler;
  requestVoucherUploadUrl: RequestExpenseVoucherUploadUrlHandler;
  updateExpense: UpdateExpenseHandler;
  voidExpense: VoidExpenseHandler;
  getExpense: GetExpenseHandler;
  listExpenses: ListExpensesHandler;
  createCategory: CreateExpenseCategoryHandler;
  updateCategory: UpdateExpenseCategoryHandler;
  listCategories: ListExpenseCategoriesHandler;
  getFinancialKpis: GetFinancialKpisHandler;
  voucherStorage: GcsExpenseVoucherService;
}

export interface ExpensesTestFixture {
  db: TestDatabase;
  prisma: PrismaClient;
  orgId: string;
  roleIds: Map<string, string>;
  companyA: string;
  branchA: string;
  branchA2: string;
  companyB: string;
  branchB: string;
  vehicleA: string;
  vehiclePlate: string;
  catLuzId: string;
  catRepuestosId: string;
  UID_ADMIN: string;
  UID_UNAUTHORIZED: string;
  clock: ControllableClock;
  voucherStorage: GcsExpenseVoucherService;
  registerVoucher: (
    companyId: string,
    voucherDocumentId?: string,
    options?: { sizeBytes?: number; contentType?: string; content?: Buffer },
  ) => string;
  buildHandlers: (companyId: string, branchId: string, roleKey?: string) => ExpensesHandlersStack;
  teardown: () => Promise<void>;
}

export async function createExpensesTestFixture(): Promise<ExpensesTestFixture> {
  const db = await getTestDatabase();
  const prisma = db.prisma;
  const orgId = randomUUID();
  const roleIds = await ensureSystemRoles(prisma, orgId);

  const companyA = randomUUID();
  const branchA = randomUUID();
  const branchA2 = randomUUID();
  const companyB = randomUUID();
  const branchB = randomUUID();
  const vehicleA = randomUUID();
  const vehiclePlate = `EXP-${vehicleA.slice(0, 4).toUpperCase()}`;

  const UID_ADMIN = 'uid-finanzas-a';
  const UID_UNAUTHORIZED = 'uid-unauthorized-campo';

  // 2026-11-03 15:00 UTC = 2026-11-03 10:00 America/Lima
  const clock = new ControllableClock(new Date('2026-11-03T15:00:00.000Z'));

  await prisma.company.createMany({
    data: [
      { id: companyA, organizationId: orgId, name: 'VeloxRent S.A.C.' },
      { id: companyB, organizationId: orgId, name: 'Casa del Auto S.A.C.' },
    ],
  });

  await prisma.branch.createMany({
    data: [
      { id: branchA, companyId: companyA, name: 'Sede Principal Huancayo' },
      { id: branchA2, companyId: companyA, name: 'Sede Secundaria El Tambo' },
      { id: branchB, companyId: companyB, name: 'Sede Principal Lima' },
    ],
  });

  await prisma.vehicle.create({
    data: {
      id: vehicleA,
      organizationId: orgId,
      operatingCompanyId: companyA,
      branchId: branchA,
      plate: vehiclePlate,
      brand: 'Toyota',
      model: 'Hilux',
      year: 2023,
      color: 'Blanco',
      category: 'PICKUP',
      status: 'AVAILABLE',
      dailyRate: 250,
      depositMinimum: 2000,
      passengerCapacity: 5,
      fuelPrice: 6.8,
    },
  });

  const finanzasId = roleIds.get('FINANZAS')!;
  const gerenciaId = roleIds.get('GERENCIA')!;
  const campoId = roleIds.get('CAMPO')!;

  await prisma.rolePermissionMatrixVersion.createMany({
    data: [
      { organizationId: orgId, version: 1, roleId: finanzasId, action: 'EXPENSE.READ', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: finanzasId, action: 'EXPENSE.CREATE', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: finanzasId, action: 'EXPENSE.VOID', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: finanzasId, action: 'REPORT.READ_FINANCIAL', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: gerenciaId, action: 'EXPENSE.MANAGE_CATEGORIES', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: gerenciaId, action: 'EXPENSE.READ', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: gerenciaId, action: 'EXPENSE.VOID', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: gerenciaId, action: 'REPORT.READ_FINANCIAL', allowed: true, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: campoId, action: 'EXPENSE.READ', allowed: false, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: campoId, action: 'EXPENSE.CREATE', allowed: false, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: campoId, action: 'EXPENSE.VOID', allowed: false, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: campoId, action: 'EXPENSE.MANAGE_CATEGORIES', allowed: false, createdBy: 'admin' },
      { organizationId: orgId, version: 1, roleId: campoId, action: 'REPORT.READ_FINANCIAL', allowed: true, createdBy: 'admin' },
    ],
  });

  const catLuz = await prisma.expenseCategory.create({
    data: {
      organizationId: orgId,
      operatingCompanyId: companyA,
      code: 'LUZ',
      name: 'Luz',
      group: 'SERVICIOS_BASICOS',
      requiresVehicle: false,
      active: true,
      createdBy: 'seed',
      updatedBy: 'seed',
    },
  });

  const catRepuestos = await prisma.expenseCategory.create({
    data: {
      organizationId: orgId,
      operatingCompanyId: companyA,
      code: 'REPUESTOS',
      name: 'Repuestos',
      group: 'MANTENIMIENTO_VEHICULO',
      requiresVehicle: true,
      active: true,
      createdBy: 'seed',
      updatedBy: 'seed',
    },
  });

  const voucherStorage = new GcsExpenseVoucherService();

  function buildPrismaService(): PrismaService {
    return prisma as unknown as PrismaService;
  }

  function buildWorkContext(companyId: string, branchId: string, roleKey: string) {
    return {
      authorize: async () => ({
        organizationId: orgId,
        companyId,
        branchId,
        roleId: roleIds.get(roleKey)!,
        roleKey,
        roleName: roleKey,
      }),
    } as unknown as WorkContextAuthorizationService;
  }

  function buildHandlers(companyId: string, branchId: string, roleKey: string = 'FINANZAS'): ExpensesHandlersStack {
    const ps = buildPrismaService();
    const workContext = buildWorkContext(companyId, branchId, roleKey);
    const matrixAuth = new MatrixAuthorizationService(new PrismaRolePermissionMatrixRepository(ps));
    const accessService = new ExpenseAccessService(workContext as any, matrixAuth, ps);
    const auditRepo = new PrismaAuditEventRepository(ps);
    const outboxRepo = new PrismaOutboxEventRepository(ps);
    const expenseRepo = new PrismaExpenseRepository(ps);
    const categoryRepo = new PrismaExpenseCategoryRepository(ps);

    return {
      createExpense: new CreateExpenseHandler(
        expenseRepo,
        categoryRepo,
        voucherStorage,
        accessService,
        auditRepo,
        outboxRepo,
        clock,
        ps,
      ),
      requestVoucherUploadUrl: new RequestExpenseVoucherUploadUrlHandler(
        accessService,
        voucherStorage,
      ),
      updateExpense: new UpdateExpenseHandler(
        expenseRepo,
        accessService,
        auditRepo,
        ps,
      ),
      voidExpense: new VoidExpenseHandler(
        expenseRepo,
        accessService,
        auditRepo,
        outboxRepo,
        clock,
        ps,
      ),
      getExpense: new GetExpenseHandler(expenseRepo, accessService),
      listExpenses: new ListExpensesHandler(expenseRepo, accessService),
      createCategory: new CreateExpenseCategoryHandler(
        categoryRepo,
        accessService,
        auditRepo,
        outboxRepo,
        ps,
      ),
      updateCategory: new UpdateExpenseCategoryHandler(
        categoryRepo,
        accessService,
        auditRepo,
        outboxRepo,
        ps,
      ),
      listCategories: new ListExpenseCategoriesHandler(categoryRepo, accessService),
      getFinancialKpis: new GetFinancialKpisHandler(
        workContext,
        matrixAuth,
        ps,
        new FinancialExpensesAggregatorService(ps),
        new FinancialRevenueAggregatorService(ps),
      ),
      voucherStorage,
    };
  }

  process.env.LOCAL_STORAGE_ENABLED = 'true';
  process.env.NODE_ENV = 'development';
  process.env.API_BASE_URL = 'http://localhost:3000';

  const registerVoucher = (
    companyId: string,
    voucherDocumentId: string = randomUUID(),
    options?: { sizeBytes?: number; contentType?: string; content?: Buffer },
  ) => {
    const dir = path.join(localDevStorageDir(), 'expenses', companyId);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, voucherDocumentId);
    const size = options?.sizeBytes ?? 1024 * 10;
    const contentType = options?.contentType ?? 'image/jpeg';
    const content = options?.content ?? Buffer.alloc(size, 0);

    if (contentType === 'application/pdf' && content.length >= 4) {
      Buffer.from('%PDF-1.4\n').copy(content, 0);
    } else if (contentType === 'image/jpeg' && content.length >= 3) {
      content[0] = 0xff;
      content[1] = 0xd8;
      content[2] = 0xff;
    } else if (contentType === 'image/png' && content.length >= 4) {
      Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(content, 0);
    } else if (contentType === 'application/zip' && content.length >= 4) {
      Buffer.from('PK\x03\x04').copy(content, 0);
    }

    fs.writeFileSync(filePath, content);
    fs.writeFileSync(`${filePath}.meta.json`, JSON.stringify({ sizeBytes: size, contentType }));
    return voucherDocumentId;
  };

  return {
    db,
    prisma,
    orgId,
    roleIds,
    companyA,
    branchA,
    branchA2,
    companyB,
    branchB,
    vehicleA,
    vehiclePlate,
    catLuzId: catLuz.id,
    catRepuestosId: catRepuestos.id,
    UID_ADMIN,
    UID_UNAUTHORIZED,
    clock,
    voucherStorage,
    registerVoucher,
    buildHandlers,
    teardown: async () => {
      try {
        fs.rmSync(path.join(localDevStorageDir(), 'expenses', companyA), { recursive: true, force: true });
        fs.rmSync(path.join(localDevStorageDir(), 'expenses', companyB), { recursive: true, force: true });
      } catch {
        // cleanup silent
      }
      await db.stop();
    },
  };
}
