/**
 * Script standalone idempotente para sembrar las 7 categorías iniciales de gastos
 * en empresas reales (Duodécima tanda: Bloque G / BR-GAS-001..008 / sección 1.3).
 *
 * NOTA: NO está conectado a migraciones ni a ningún hook de deploy.
 *
 * USO:
 *   npx ts-node -P apps/api/tsconfig.json apps/api/src/scripts/seed-expense-categories.ts [--company-id <uuid>]
 */
import { PrismaClient } from '@prisma/client';

export const INITIAL_EXPENSE_CATEGORIES = [
  {
    code: 'LUZ',
    name: 'Luz',
    group: 'SERVICIOS_BASICOS',
    requiresVehicle: false,
  },
  {
    code: 'AGUA',
    name: 'Agua',
    group: 'SERVICIOS_BASICOS',
    requiresVehicle: false,
  },
  {
    code: 'COMBUSTIBLE',
    name: 'Combustible',
    group: 'MANTENIMIENTO_VEHICULO',
    requiresVehicle: true,
  },
  {
    code: 'REPUESTOS',
    name: 'Repuestos',
    group: 'MANTENIMIENTO_VEHICULO',
    requiresVehicle: true,
  },
  {
    code: 'TALLER_MECANICO',
    name: 'Taller mecánico y mano de obra',
    group: 'MANTENIMIENTO_VEHICULO',
    requiresVehicle: true,
  },
  {
    code: 'ENVIO_REPUESTOS',
    name: 'Envío de repuestos',
    group: 'MANTENIMIENTO_VEHICULO',
    requiresVehicle: true,
  },
  {
    code: 'OTROS_GASTOS',
    name: 'Otros gastos',
    group: 'OTROS',
    requiresVehicle: false,
  },
] as const;

export async function seedExpenseCategoriesForCompany(
  prisma: PrismaClient,
  companyId: string,
  organizationId: string,
  actor: string = 'system-seed',
): Promise<number> {
  let createdCount = 0;

  for (const cat of INITIAL_EXPENSE_CATEGORIES) {
    const existing = await prisma.expenseCategory.findUnique({
      where: {
        operatingCompanyId_code: {
          operatingCompanyId: companyId,
          code: cat.code,
        },
      },
    });

    if (!existing) {
      await prisma.expenseCategory.create({
        data: {
          organizationId,
          operatingCompanyId: companyId,
          code: cat.code,
          name: cat.name,
          group: cat.group,
          requiresVehicle: cat.requiresVehicle,
          active: true,
          createdBy: actor,
          updatedBy: actor,
        },
      });
      createdCount++;
    }
  }

  return createdCount;
}

function parseArg(flag: string): string | undefined {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  return index !== -1 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const targetCompanyId = parseArg('--company-id');

    const companies = targetCompanyId
      ? await prisma.company.findMany({ where: { id: targetCompanyId } })
      : await prisma.company.findMany({ orderBy: { name: 'asc' } });

    if (companies.length === 0) {
      console.warn('No se encontraron empresas para sembrar categorías de gasto.');
      return;
    }

    console.log(`Sembrando categorías de gastos para ${companies.length} empresa(s)...`);

    for (const company of companies) {
      const count = await seedExpenseCategoriesForCompany(
        prisma,
        company.id,
        company.organizationId,
      );
      console.log(`✓ Empresa «${company.name}» (${company.id}): ${count} categorías creadas.`);
    }

    console.log('Finalizado exitosamente.');
  } finally {
    await prisma.$disconnect();
  }
}

if (process.env.NODE_ENV !== 'test' && typeof require !== 'undefined' && require.main === module) {
  main().catch((err) => {
    console.error('Error en seed-expense-categories:', err);
    process.exit(1);
  });
}
