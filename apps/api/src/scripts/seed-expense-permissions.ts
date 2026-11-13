/**
 * Script standalone idempotente para sembrar los 4 permisos del módulo GASTOS (Bloque G)
 * en matrices de permisos ya guardadas en la base de datos (F-06 / E-01 / BR-GAS-011).
 *
 * RESPETO A LA INMUTABILIDAD Y VERSIONAMIENTO (patrón PUT /admin/roles/permissions):
 * - Las versiones anteriores de la matriz son estrictamente INMUTABLES (no se modifican filas existentes).
 * - Para cada ámbito (organización, empresa o sede) que ya tenga una versión guardada:
 *   - Si la versión vigente ya cuenta con los 4 permisos EXPENSE.*, se omite (idempotente).
 *   - Si le faltan permisos de GASTOS, calcula la siguiente versión global (nextVersion = max(version) + 1),
 *     copia todas las filas de la versión anterior y agrega las 4 acciones de EXPENSE.*:
 *     - allowed: false (DENEGADO) para todos los roles operativos de sistema.
 *     - allowed: true (PERMITIDO) únicamente para PLATFORM_ADMIN.
 *
 * FILOSOFÍA DE AUTORIZACIÓN:
 * - MatrixAuthorizationService opera bajo «deny-by-default»: si una fila (roleId, action) no existe
 *   en ninguna capa vigente de la matriz o si allowed === false, la acción es DENEGADA (403 Forbidden).
 *
 * ACTIVACIÓN DESDE ADM-02:
 * 1. Ingresar al portal web con un usuario que posea permiso ADMIN.MANAGE_PERMISSIONS (ej. PLATFORM_ADMIN).
 * 2. Navegar a la pantalla de "Roles y Permisos" (/admin/permissions).
 * 3. Seleccionar el ámbito deseado (Organización, Empresa o Sede).
 * 4. Localizar el rol a configurar (ej. Finanzas, Administración, Gerencia) y desplegar el módulo "GASTOS".
 * 5. Marcar las casillas de los permisos correspondientes (READ, CREATE, VOID, MANAGE_CATEGORIES).
 * 6. Guardar cambios. Esto genera una nueva versión versionada en la BD con los permisos activos.
 *
 * USO:
 *   npx ts-node -P apps/api/tsconfig.json apps/api/src/scripts/seed-expense-permissions.ts [--organization-id <uuid>]
 */
import { PrismaClient } from '@prisma/client';

export const EXPENSE_ACTIONS = [
  'EXPENSE.READ',
  'EXPENSE.CREATE',
  'EXPENSE.VOID',
  'EXPENSE.MANAGE_CATEGORIES',
] as const;

export interface SeedExpensePermissionsResult {
  processedScopes: number;
  newVersionsCreated: number;
  skippedScopes: number;
}

export async function seedExpensePermissionsForSavedMatrices(
  prisma: PrismaClient,
  targetOrganizationId?: string,
  actor: string = 'seed-expense-permissions',
): Promise<SeedExpensePermissionsResult> {
  const whereOrg = targetOrganizationId ? { organizationId: targetOrganizationId } : {};

  // Obtener las organizaciones que tienen al menos una versión guardada
  const orgGroups = await prisma.rolePermissionMatrixVersion.groupBy({
    by: ['organizationId'],
    where: whereOrg,
    orderBy: { organizationId: 'asc' },
  });

  let processedScopes = 0;
  let newVersionsCreated = 0;
  let skippedScopes = 0;

  for (const { organizationId } of orgGroups) {
    // Obtener los roles de esta organización
    const roles = await prisma.role.findMany({
      where: { organizationId },
      select: { id: true, key: true, name: true },
    });

    if (roles.length === 0) continue;

    // Obtener los ámbitos distintos guardados para esta organización
    const scopes = await prisma.rolePermissionMatrixVersion.groupBy({
      by: ['companyId', 'branchId'],
      where: { organizationId },
    });

    for (const scope of scopes) {
      processedScopes++;
      const { companyId, branchId } = scope;

      // Obtener la fila más reciente para este ámbito para conocer la versión vigente
      const latestScopeRow = await prisma.rolePermissionMatrixVersion.findFirst({
        where: { organizationId, companyId, branchId },
        orderBy: { version: 'desc' },
      });

      if (!latestScopeRow) {
        skippedScopes++;
        continue;
      }

      const currentVersion = latestScopeRow.version;

      // Cargar todas las filas de la versión vigente de este ámbito
      const currentRows = await prisma.rolePermissionMatrixVersion.findMany({
        where: { organizationId, version: currentVersion },
      });

      // Determinar si faltan acciones de EXPENSE.* para algún rol
      const missingEntries: Array<{
        roleId: string;
        action: string;
        allowed: boolean;
      }> = [];

      for (const role of roles) {
        const isPlatformAdmin = role.key === 'PLATFORM_ADMIN';
        for (const action of EXPENSE_ACTIONS) {
          const exists = currentRows.some(
            (r) => r.roleId === role.id && r.action === action,
          );
          if (!exists) {
            missingEntries.push({
              roleId: role.id,
              action,
              allowed: isPlatformAdmin,
            });
          }
        }
      }

      // Si ya están todas las entradas presentes en la versión vigente, no se crea versión nueva (idempotente)
      if (missingEntries.length === 0) {
        skippedScopes++;
        continue;
      }

      // Calcular la siguiente versión global para la organización
      const maxVersionAgg = await prisma.rolePermissionMatrixVersion.aggregate({
        where: { organizationId },
        _max: { version: true },
      });
      const nextVersion = (maxVersionAgg._max.version ?? 0) + 1;

      // Construir las filas de la NUEVA versión: copia íntegra de la anterior + nuevas acciones
      const newRows = currentRows.map((row) => ({
        organizationId,
        version: nextVersion,
        roleId: row.roleId,
        companyId,
        branchId,
        action: row.action,
        allowed: row.allowed,
        createdBy: actor,
      }));

      for (const missing of missingEntries) {
        newRows.push({
          organizationId,
          version: nextVersion,
          roleId: missing.roleId,
          companyId,
          branchId,
          action: missing.action,
          allowed: missing.allowed,
          createdBy: actor,
        });
      }

      await prisma.rolePermissionMatrixVersion.createMany({
        data: newRows,
      });

      newVersionsCreated++;
    }
  }

  return { processedScopes, newVersionsCreated, skippedScopes };
}

function parseArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  return index !== -1 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const organizationId = parseArg('--organization-id');

  try {
    console.log('[seed-expense-permissions] Iniciando siembra versionada e inmutable de permisos EXPENSE...');
    if (organizationId) {
      console.log(`[seed-expense-permissions] Filtrando por organizationId: ${organizationId}`);
    }

    const result = await seedExpensePermissionsForSavedMatrices(prisma, organizationId);
    console.log(
      `[seed-expense-permissions] Completado exitosamente: ` +
        `${result.processedScopes} ámbitos revisados, ` +
        `${result.newVersionsCreated} nuevas versiones creadas, ` +
        `${result.skippedScopes} ámbitos omitidos (ya contaban con los permisos vigentes).`,
    );
  } catch (error) {
    console.error('[seed-expense-permissions] Error durante la ejecución:', error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (process.env.NODE_ENV !== 'test' && typeof require !== 'undefined' && require.main === module) {
  void main();
}
