import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, HTTP_CODE_METADATA, INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { getMetadataStorage } from 'class-validator';
import * as yaml from 'js-yaml';
import { ExpensesController } from './expenses.controller';
import { ExpenseCategoriesController } from './expense-categories.controller';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { RequestExpenseVoucherUploadUrlDto } from './dto/request-expense-voucher-upload-url.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { VoidExpenseDto } from './dto/void-expense.dto';
import { ListExpensesQueryDto } from './dto/list-expenses-query.dto';
import { CreateExpenseCategoryDto } from './dto/create-expense-category.dto';
import { UpdateExpenseCategoryDto } from './dto/update-expense-category.dto';
import { ListExpenseCategoriesQueryDto } from './dto/list-expense-categories-query.dto';
import { toExpenseCategoryResponse, toExpenseResponse } from './expenses.mapper';
import { IdempotencyInterceptor } from '../../../../common/http/idempotency.interceptor';
import {
  EXPENSE_CATEGORY_GROUPS,
  EXPENSE_DESCRIPTION_MAX_LENGTH,
  EXPENSE_LIST_DEFAULT_LIMIT,
  EXPENSE_LIST_MAX_LIMIT,
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_STATUSES,
  EXPENSE_VOID_REASON_MAX_LENGTH,
  ExpenseCategoryRecord,
  ExpenseRecord,
} from '../../domain/expense.types';
import {
  ExpenseAlreadyVoidedError,
  ExpenseCategoryCodeAlreadyExistsError,
  ExpenseCategoryInactiveError,
  ExpenseCategoryNotFoundError,
  ExpenseFutureDateError,
  ExpenseInvalidAmountError,
  ExpenseNotFoundError,
  ExpenseRequiredVehicleMissingError,
  ExpenseVersionConflictError,
  ExpenseVoidReasonInvalidError,
  ExpenseVoucherRequiredError,
} from '../../domain/expense-errors';

const SPEC_PATH = path.resolve(__dirname, '../../../../../../../packages/contracts/openapi/expenses.yaml');
const spec = yaml.load(fs.readFileSync(SPEC_PATH, 'utf8')) as any;

type Operation = { operationId: string; parameters?: any[]; responses: Record<string, any>; requestBody?: any };

function resolveRef(ref: string): any {
  return ref
    .replace(/^#\//, '')
    .split('/')
    .reduce((node: any, key: string) => node[key], spec);
}

function deref(node: any): any {
  return node && node.$ref ? resolveRef(node.$ref) : node;
}

function flatten(schema: any): { required: string[]; properties: Record<string, any> } {
  const s = deref(schema);
  if (s.allOf) {
    return s.allOf.map(flatten).reduce(
      (acc: any, part: any) => ({
        required: [...acc.required, ...part.required],
        properties: { ...acc.properties, ...part.properties },
      }),
      { required: [], properties: {} },
    );
  }
  return { required: s.required ?? [], properties: s.properties ?? {} };
}

function dtoFields(dto: new () => unknown): { all: string[]; required: string[] } {
  const metas = getMetadataStorage().getTargetValidationMetadatas(dto, '', true, false);
  const all = [...new Set(metas.map((m) => m.propertyName))].sort();
  const optional = new Set(metas.filter((m) => m.type === 'conditionalValidation').map((m) => m.propertyName));
  return { all, required: all.filter((p) => !optional.has(p)).sort() };
}

const HTTP: Record<number, string> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PATCH]: 'patch',
};

function extractControllerRoutes(controllerClass: any, basePath: string) {
  const proto = controllerClass.prototype as any;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor' && Reflect.hasMetadata(METHOD_METADATA, proto[name]))
    .map((name) => {
      const handler = proto[name];
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string;
      const openApiPath = (basePath + (sub === '/' || sub === '' ? '' : `/${sub}`)).replace(/:id/g, '{id}');
      const method = HTTP[Reflect.getMetadata(METHOD_METADATA, handler)];
      const httpCode = Reflect.getMetadata(HTTP_CODE_METADATA, handler) ?? (method === 'post' ? 201 : 200);
      const interceptors = (Reflect.getMetadata(INTERCEPTORS_METADATA, handler) ?? []) as unknown[];
      return { name, openApiPath, method, httpCode, idempotent: interceptors.includes(IdempotencyInterceptor) };
    });
}

function allControllerRoutes() {
  return [
    ...extractControllerRoutes(ExpensesController, '/expenses'),
    ...extractControllerRoutes(ExpenseCategoriesController, '/expense-categories'),
  ];
}

const queryNames = (op: Operation) =>
  (op.parameters ?? [])
    .map(deref)
    .filter((p: any) => p.in === 'query')
    .map((p: any) => p.name)
    .sort();

describe('Contrato OpenAPI expenses.yaml vs backend', () => {
  const routes = allControllerRoutes();

  it('declara la versión fija 0.2.1 del contrato expenses.yaml (Duodécima tanda: Bloque G)', () => {
    expect(spec.info.version).toBe('0.2.1');
    expect(spec.info.title).toBe('KAIROS ERP — Expenses API');
  });

  it('cada ruta de los controllers existe en OpenAPI y viceversa (9 operaciones)', () => {
    const fromController = routes.map((r) => `${r.method} ${r.openApiPath}`).sort();
    const fromSpec = Object.entries(spec.paths)
      .flatMap(([p, ops]: [string, any]) => Object.keys(ops).map((m) => `${m} ${p}`))
      .sort();
    expect(fromController).toEqual(fromSpec);
    expect(fromController).toHaveLength(9);
  });

  it('los códigos HTTP de éxito de cada operación coinciden con el contrato', () => {
    for (const r of routes) {
      const op = spec.paths[r.openApiPath][r.method];
      expect(op.responses).toHaveProperty(String(r.httpCode));
    }
  });

  it('todo POST aplica IdempotencyInterceptor y declara el header Idempotency-Key', () => {
    for (const r of routes.filter((x) => x.method === 'post')) {
      const op = spec.paths[r.openApiPath].post;
      const params = (op.parameters ?? []).map(deref).map((p: any) => p.name);
      expect({ op: op.operationId, interceptor: r.idempotent, header: params.includes('Idempotency-Key') }).toEqual({
        op: op.operationId,
        interceptor: true,
        header: true,
      });
    }
  });

  it('PATCH /expenses/{id} y POST /expenses/{id}/commands/void exigen If-Match en OpenAPI', () => {
    for (const [p, m] of [
      ['/expenses/{id}', 'patch'],
      ['/expenses/{id}/commands/void', 'post'],
    ]) {
      const op = spec.paths[p][m];
      const ifMatch = (op.parameters ?? []).map(deref).find((param: any) => param.name === 'If-Match');
      expect({ path: p, required: ifMatch?.required, in: ifMatch?.in }).toEqual({
        path: p,
        required: true,
        in: 'header',
      });
    }
  });

  it('CreateExpenseRequest: campos requeridos y tipos coinciden con CreateExpenseDto', () => {
    const contract = flatten(spec.components.schemas.CreateExpenseRequest);
    const fields = dtoFields(CreateExpenseDto);
    expect([...contract.required].sort()).toEqual(fields.required);
    for (const prop of Object.keys(contract.properties)) {
      expect(fields.all).toContain(prop);
    }
  });

  it('CreateExpenseCategoryRequest: campos requeridos y tipos coinciden con CreateExpenseCategoryDto', () => {
    const contract = flatten(spec.components.schemas.CreateExpenseCategoryRequest);
    const fields = dtoFields(CreateExpenseCategoryDto);
    expect([...contract.required].sort()).toEqual(fields.required);
    for (const prop of Object.keys(contract.properties)) {
      expect(fields.all).toContain(prop);
    }
  });

  it('RequestExpenseVoucherUploadUrlRequest: campos requeridos y tipos coinciden con RequestExpenseVoucherUploadUrlDto', () => {
    const contract = flatten(spec.components.schemas.RequestExpenseVoucherUploadUrlRequest);
    const fields = dtoFields(RequestExpenseVoucherUploadUrlDto);
    expect([...contract.required].sort()).toEqual(fields.required);
    for (const prop of Object.keys(contract.properties)) {
      expect(fields.all).toContain(prop);
    }
  });

  it('UpdateExpenseRequest y VoidExpenseRequest coinciden con sus DTOs', () => {
    const updateContract = flatten(spec.components.schemas.UpdateExpenseRequest);
    const updateFields = dtoFields(UpdateExpenseDto);
    for (const prop of Object.keys(updateContract.properties)) {
      expect(updateFields.all).toContain(prop);
    }

    const voidContract = flatten(spec.components.schemas.VoidExpenseRequest);
    const voidFields = dtoFields(VoidExpenseDto);
    expect([...voidContract.required].sort()).toEqual(voidFields.required);
  });

  it('límites de texto coinciden entre OpenAPI y constantes de dominio', () => {
    expect(spec.components.schemas.CreateExpenseRequest.properties.description.maxLength).toBe(
      EXPENSE_DESCRIPTION_MAX_LENGTH,
    );
    expect(spec.components.schemas.VoidExpenseRequest.properties.reason.maxLength).toBe(
      EXPENSE_VOID_REASON_MAX_LENGTH,
    );
  });

  it('parámetros de query de GET /expenses y GET /expense-categories coinciden con sus DTOs', () => {
    expect(queryNames(spec.paths['/expenses'].get)).toEqual(dtoFields(ListExpensesQueryDto).all);
    expect(queryNames(spec.paths['/expense-categories'].get)).toEqual(dtoFields(ListExpenseCategoriesQueryDto).all);
    const limit = spec.paths['/expenses'].get.parameters.find((p: any) => p.name === 'limit').schema;
    expect({ maximum: limit.maximum, default: limit.default }).toEqual({
      maximum: EXPENSE_LIST_MAX_LIMIT,
      default: EXPENSE_LIST_DEFAULT_LIMIT,
    });
  });

  it.each([
    ['ExpenseStatus', EXPENSE_STATUSES],
    ['ExpenseCategoryGroup', EXPENSE_CATEGORY_GROUPS],
    ['ExpensePaymentMethod', EXPENSE_PAYMENT_METHODS],
  ])('enum %s coincide con las constantes del dominio', (name, domainValues) => {
    const specValues = [...spec.components.schemas[name].enum].sort();
    expect(specValues).toEqual([...domainValues].sort());
  });

  function expectMapperMatchesSchema(schemaName: string, mapperOutput: object) {
    const mapperKeys = Object.keys(mapperOutput).sort();
    const contract = flatten(spec.components.schemas[schemaName]);
    const specProperties = Object.keys(contract.properties).sort();
    expect({ schema: schemaName, missingRequired: contract.required.filter((k) => !mapperKeys.includes(k)) }).toEqual({
      schema: schemaName,
      missingRequired: [],
    });
    expect({ schema: schemaName, extra: mapperKeys.filter((k) => !specProperties.includes(k)) }).toEqual({
      schema: schemaName,
      extra: [],
    });
  }

  it('ExpenseResponse y ExpenseCategoryResponse: claves exactas del contrato', () => {
    const category: ExpenseCategoryRecord = {
      id: 'cat-1',
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      code: 'LUZ',
      name: 'Luz',
      group: 'SERVICIOS_BASICOS',
      requiresVehicle: false,
      active: true,
      createdAt: new Date(),
      createdBy: 'uid-1',
      updatedAt: new Date(),
      updatedBy: 'uid-1',
    };
    const expense: ExpenseRecord = {
      id: 'exp-1',
      organizationId: 'org-1',
      operatingCompanyId: 'comp-1',
      branchId: 'branch-1',
      categoryId: 'cat-1',
      category,
      expenseDate: new Date('2026-11-03T00:00:00.000Z'),
      amount: 180.5,
      currency: 'PEN',
      provider: 'Electrocentro',
      description: 'Pago de luz',
      vehicleId: null,
      vehiclePlate: null,
      voucherDocumentId: 'v-1',
      voucherFileType: 'image/jpeg',
      paymentMethod: 'TRANSFERENCIA',
      paymentOperationNumber: 'OP-123',
      status: 'ACTIVE',
      voidReason: null,
      voidedBy: null,
      voidedAt: null,
      createdAt: new Date(),
      createdBy: 'uid-1',
      updatedAt: new Date(),
      updatedBy: 'uid-1',
      version: 1,
    };

    const catResp = toExpenseCategoryResponse(category);
    const expResp = toExpenseResponse(expense, 'https://storage.googleapis.com/bucket/voucher.jpg');

    expectMapperMatchesSchema('ExpenseCategoryResponse', catResp);
    expectMapperMatchesSchema('ExpenseResponse', expResp);
    expect(expResp.companyId).toBe(expense.operatingCompanyId);
    expect(expResp).not.toHaveProperty('organizationId');
  });

  it('códigos de error del runtime coinciden con los documentados en OpenAPI (400, 404, 409, 412, 422)', () => {
    expect(new ExpenseNotFoundError().httpStatus).toBe(404);
    expect(new ExpenseCategoryNotFoundError().httpStatus).toBe(404);
    expect(new ExpenseAlreadyVoidedError().httpStatus).toBe(409);
    expect(new ExpenseCategoryCodeAlreadyExistsError('LUZ').httpStatus).toBe(409);
    expect(new ExpenseVersionConflictError().httpStatus).toBe(412);
    expect(new ExpenseFutureDateError('2026-11-04', '2026-11-03').httpStatus).toBe(422);
    expect(new ExpenseRequiredVehicleMissingError().httpStatus).toBe(422);
    expect(new ExpenseVoucherRequiredError().httpStatus).toBe(422);
    expect(new ExpenseCategoryInactiveError().httpStatus).toBe(422);
    expect(new ExpenseInvalidAmountError().httpStatus).toBe(400);
    expect(new ExpenseVoidReasonInvalidError().httpStatus).toBe(400);

    const text = JSON.stringify(spec);
    for (const code of [
      'EXPENSE_REQUIRED_VEHICLE_MISSING',
    ]) {
      expect(text).toContain(code);
    }
  });
});
