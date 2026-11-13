import { ExpenseCategoriesController } from './expense-categories.controller';
import { ExpenseCategoryRecord } from '../../domain/expense.types';

describe('ExpenseCategoriesController', () => {
  let controller: ExpenseCategoriesController;
  let createCategoryHandler: any;
  let updateCategoryHandler: any;
  let listCategoriesHandler: any;

  const mockCategory: ExpenseCategoryRecord = {
    id: 'cat-1',
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    code: 'LUZ',
    name: 'Luz',
    group: 'SERVICIOS_BASICOS',
    requiresVehicle: false,
    active: true,
    createdAt: new Date('2026-11-03T10:00:00.000Z'),
    createdBy: 'uid-1',
    updatedAt: new Date('2026-11-03T10:00:00.000Z'),
    updatedBy: 'uid-1',
  };

  beforeEach(() => {
    createCategoryHandler = { execute: jest.fn().mockResolvedValue(mockCategory) };
    updateCategoryHandler = { execute: jest.fn().mockResolvedValue({ ...mockCategory, name: 'Luz actualizada' }) };
    listCategoriesHandler = { execute: jest.fn().mockResolvedValue([mockCategory]) };

    controller = new ExpenseCategoriesController(
      createCategoryHandler,
      updateCategoryHandler,
      listCategoriesHandler,
    );
  });

  it('listExpenseCategories lista categorías mapeadas', async () => {
    const res = await controller.listExpenseCategories(
      { firebaseUid: 'uid-1' } as any,
      { companyId: 'comp-1' } as any,
    );
    expect(res).toHaveLength(1);
    expect(res[0].code).toBe('LUZ');
  });

  it('createExpenseCategory crea nueva categoría', async () => {
    const res = await controller.createExpenseCategory(
      { firebaseUid: 'uid-1' } as any,
      {
        companyId: 'comp-1',
        code: 'LUZ',
        name: 'Luz',
        group: 'SERVICIOS_BASICOS',
        requiresVehicle: false,
      },
    );
    expect(res.id).toBe('cat-1');
    expect(createCategoryHandler.execute).toHaveBeenCalled();
  });

  it('updateExpenseCategory actualiza categoría existente', async () => {
    const res = await controller.updateExpenseCategory(
      { firebaseUid: 'uid-1' } as any,
      'cat-1',
      { name: 'Luz actualizada' },
    );
    expect(res.name).toBe('Luz actualizada');
    expect(updateCategoryHandler.execute).toHaveBeenCalled();
  });
});
