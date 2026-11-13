import { seedExpensePermissionsForSavedMatrices, EXPENSE_ACTIONS } from './seed-expense-permissions';

describe('seedExpensePermissionsForSavedMatrices (F-06)', () => {
  it('crea una nueva versión inmutable copiando la anterior y añadiendo los 4 permisos de EXPENSE (respetando PUT /admin/roles/permissions)', async () => {
    // Estado inicial en BD simulada: Versión 1 con un permiso existente
    const databaseRows: any[] = [
      {
        organizationId: 'org-1',
        version: 1,
        roleId: 'role-fin',
        companyId: null,
        branchId: null,
        action: 'PAYMENT.READ',
        allowed: true,
        createdBy: 'initial-seed',
      },
      {
        organizationId: 'org-1',
        version: 1,
        roleId: 'role-admin-plat',
        companyId: null,
        branchId: null,
        action: 'PAYMENT.READ',
        allowed: true,
        createdBy: 'initial-seed',
      },
    ];

    const prismaMock: any = {
      rolePermissionMatrixVersion: {
        groupBy: jest.fn().mockImplementation(({ by }) => {
          if (by.includes('organizationId') && by.length === 1) {
            return Promise.resolve([{ organizationId: 'org-1' }]);
          }
          if (by.includes('companyId') && by.includes('branchId')) {
            return Promise.resolve([{ companyId: null, branchId: null }]);
          }
          return Promise.resolve([]);
        }),
        findFirst: jest.fn().mockImplementation(({ where }) => {
          const matching = databaseRows
            .filter(
              (r) =>
                r.organizationId === where.organizationId &&
                r.companyId === where.companyId &&
                r.branchId === where.branchId,
            )
            .sort((a, b) => b.version - a.version);
          return Promise.resolve(matching[0] ?? null);
        }),
        findMany: jest.fn().mockImplementation(({ where }) => {
          const matching = databaseRows.filter(
            (r) => r.organizationId === where.organizationId && r.version === where.version,
          );
          return Promise.resolve(matching);
        }),
        aggregate: jest.fn().mockImplementation(({ where }) => {
          const matching = databaseRows.filter((r) => r.organizationId === where.organizationId);
          const maxVersion = matching.reduce((max, r) => Math.max(max, r.version), 0);
          return Promise.resolve({ _max: { version: maxVersion || null } });
        }),
        createMany: jest.fn().mockImplementation(({ data }) => {
          databaseRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
      role: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'role-fin', key: 'FINANZAS', name: 'Finanzas' },
          { id: 'role-admin-plat', key: 'PLATFORM_ADMIN', name: 'Administrador de Plataforma' },
        ]),
      },
    };

    // 1. Primera ejecución: debe generar versión 2
    const firstRun = await seedExpensePermissionsForSavedMatrices(prismaMock, 'org-1');
    expect(firstRun.processedScopes).toBe(1);
    expect(firstRun.newVersionsCreated).toBe(1);
    expect(firstRun.skippedScopes).toBe(0);

    // Verificar que la versión 1 sigue INTACTA (solo 2 filas originales, nunca mutada)
    const v1Rows = databaseRows.filter((r) => r.version === 1);
    expect(v1Rows).toHaveLength(2);

    // Verificar que la versión 2 fue creada con 10 filas (2 copiadas + 8 nuevas)
    const v2Rows = databaseRows.filter((r) => r.version === 2);
    expect(v2Rows).toHaveLength(10);

    // Verificar que el permiso preexistente PAYMENT.READ se preservó en la versión 2
    const v2FinPayment = v2Rows.find((r) => r.roleId === 'role-fin' && r.action === 'PAYMENT.READ');
    expect(v2FinPayment).toBeDefined();
    expect(v2FinPayment.allowed).toBe(true);

    // Verificar que FINANZAS tiene allowed = false en los 4 permisos de EXPENSE
    for (const act of EXPENSE_ACTIONS) {
      const entry = v2Rows.find((r) => r.roleId === 'role-fin' && r.action === act);
      expect(entry).toBeDefined();
      expect(entry.allowed).toBe(false);
    }

    // Verificar que PLATFORM_ADMIN tiene allowed = true en los 4 permisos de EXPENSE
    for (const act of EXPENSE_ACTIONS) {
      const entry = v2Rows.find((r) => r.roleId === 'role-admin-plat' && r.action === act);
      expect(entry).toBeDefined();
      expect(entry.allowed).toBe(true);
    }

    // 2. Segunda ejecución (idempotencia): la versión vigente (v2) ya tiene los permisos, NO debe crear v3
    const secondRun = await seedExpensePermissionsForSavedMatrices(prismaMock, 'org-1');
    expect(secondRun.processedScopes).toBe(1);
    expect(secondRun.newVersionsCreated).toBe(0);
    expect(secondRun.skippedScopes).toBe(1);

    const v3Rows = databaseRows.filter((r) => r.version === 3);
    expect(v3Rows).toHaveLength(0);
  });
});
