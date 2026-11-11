import { ExpenseAccessService } from './expense-access.service';
import { ExpenseAction } from '../../domain/expense.types';

describe('ExpenseAccessService', () => {
  let service: ExpenseAccessService;
  let workContextMock: any;
  let matrixAuthMock: any;
  let prismaMock: any;

  const mockContext = {
    userId: 'user-1',
    firebaseUid: 'fb-user-1',
    roleId: 'role-finanzas',
    roleKey: 'FINANZAS',
    companyId: 'comp-1',
    branchId: 'branch-1',
    organizationId: 'org-1',
    permissions: [],
  };

  beforeEach(() => {
    workContextMock = {
      authorize: jest.fn().mockResolvedValue(mockContext),
    };
    matrixAuthMock = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
      isAllowed: jest.fn().mockResolvedValue(true),
    };
    prismaMock = {
      userCompanyAssignment: {
        findFirst: jest.fn().mockResolvedValue({ branchId: 'branch-assigned' }),
      },
    };

    service = new ExpenseAccessService(
      workContextMock,
      matrixAuthMock,
      prismaMock,
    );
  });

  describe('authorize', () => {
    it('autoriza directamente con branchId provisto y verifica permisos EXPENSE en matrixAuth', async () => {
      const result = await service.authorize({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        action: 'READ' as ExpenseAction,
      });

      expect(prismaMock.userCompanyAssignment.findFirst).not.toHaveBeenCalled();
      expect(workContextMock.authorize).toHaveBeenCalledWith({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
      });
      expect(matrixAuthMock.assertAllowed).toHaveBeenCalledWith(
        'org-1',
        'role-finanzas',
        'EXPENSE',
        'READ',
        { companyId: 'comp-1', branchId: 'branch-1' },
      );
      expect(result).toBe(mockContext);
    });

    it('resuelve branchId desde userCompanyAssignment si no fue provisto', async () => {
      const result = await service.authorize({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        action: 'CREATE' as ExpenseAction,
      });

      expect(prismaMock.userCompanyAssignment.findFirst).toHaveBeenCalledWith({
        where: {
          firebaseUid: 'fb-user-1',
          companyId: 'comp-1',
          active: true,
          validFrom: { lte: expect.any(Date) },
          OR: [{ validUntil: null }, { validUntil: { gt: expect.any(Date) } }],
        },
        select: { branchId: true },
      });
      expect(workContextMock.authorize).toHaveBeenCalledWith({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: 'branch-assigned',
      });
      expect(result).toBe(mockContext);
    });

    it('usa branchId vacio si no se encuentra asignacion', async () => {
      prismaMock.userCompanyAssignment.findFirst.mockResolvedValue(null);

      await service.authorize({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        action: 'VOID' as ExpenseAction,
      });

      expect(workContextMock.authorize).toHaveBeenCalledWith({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: '',
      });
    });

    it('propaga error si matrixAuth.assertAllowed rechaza', async () => {
      matrixAuthMock.assertAllowed.mockRejectedValue(new Error('Acceso denegado'));

      await expect(
        service.authorize({
          firebaseUid: 'fb-user-1',
          companyId: 'comp-1',
          branchId: 'branch-1',
          action: 'MANAGE_CATEGORIES' as ExpenseAction,
        }),
      ).rejects.toThrow('Acceso denegado');
    });
  });

  describe('resolveContext', () => {
    it('resuelve contexto de trabajo sin verificar permisos de matriz', async () => {
      const result = await service.resolveContext({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
      });

      expect(workContextMock.authorize).toHaveBeenCalledWith({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
      });
      expect(matrixAuthMock.assertAllowed).not.toHaveBeenCalled();
      expect(result).toBe(mockContext);
    });

    it('busca branchId en userCompanyAssignment si branchId es nulo o indefinido', async () => {
      await service.resolveContext({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
      });

      expect(prismaMock.userCompanyAssignment.findFirst).toHaveBeenCalled();
      expect(workContextMock.authorize).toHaveBeenCalledWith({
        firebaseUid: 'fb-user-1',
        companyId: 'comp-1',
        branchId: 'branch-assigned',
      });
    });
  });

  describe('isAllowed', () => {
    it('consulta matrixAuth.isAllowed con los datos del contexto', async () => {
      const allowed = await service.isAllowed(mockContext as any, 'CREATE' as ExpenseAction);

      expect(matrixAuthMock.isAllowed).toHaveBeenCalledWith(
        'org-1',
        'role-finanzas',
        'EXPENSE',
        'CREATE',
        { companyId: 'comp-1', branchId: 'branch-1' },
      );
      expect(allowed).toBe(true);
    });
  });
});
