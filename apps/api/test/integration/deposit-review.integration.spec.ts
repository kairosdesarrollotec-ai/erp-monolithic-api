import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/common/persistence/prisma.service';
import { PrismaReturnRepository } from '../../src/modules/returns/infrastructure/persistence/prisma-return.repository';
import { PrismaReturnDamagePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-damage.persistence';
import { PrismaImmobilizationChargePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-immobilization-charge.persistence';
import { PrismaReturnEvidencePersistence } from '../../src/modules/returns/infrastructure/persistence/prisma-return-evidence.persistence';
import { getTestDatabase, TestDatabase } from '../helpers/test-database';

/**
 * REQ-VR-13 — revisión previa de garantía (tabla deposit_reviews) contra Postgres real.
 * SECURITY_RISK: la revisión de una empresa no debe verse ni colgarse de datos de otra empresa.
 * Cubre: unicidad de return_id, aislamiento por empresa/sede y limpieza en cascada.
 */
describe('DepositReview — unicidad y aislamiento multiempresa (Postgres real)', () => {
  let db: TestDatabase;
  let prisma: PrismaClient;

  const org = randomUUID();
  const companyA = randomUUID();
  const branchA = randomUUID();
  const companyB = randomUUID();
  const branchB = randomUUID();
  const customerA = randomUUID();
  const customerB = randomUUID();
  const vehicleA = randomUUID();
  const vehicleB = randomUUID();
  const rentalA = randomUUID();
  const rentalB = randomUUID();
  const returnA = randomUUID();
  const returnB = randomUUID();

  const UID_A = 'uid-it-deposit-review-a';
  const UID_B = 'uid-it-deposit-review-b';

  const scopeA = { organizationId: org, operatingCompanyId: companyA, branchId: branchA };
  const scopeB = { organizationId: org, operatingCompanyId: companyB, branchId: branchB };

  function reviewData(over: Record<string, unknown> = {}) {
    return {
      organizationId: org,
      operatingCompanyId: companyA,
      branchId: branchA,
      returnId: returnA,
      createdBy: UID_A,
      updatedBy: UID_A,
      ...over,
    };
  }

  beforeAll(async () => {
    db = await getTestDatabase();
    prisma = db.prisma;

    await prisma.company.createMany({
      data: [
        { id: companyA, organizationId: org, name: 'Empresa A Deposit Review' },
        { id: companyB, organizationId: org, name: 'Empresa B Deposit Review' },
      ],
    });
    await prisma.branch.createMany({
      data: [
        { id: branchA, companyId: companyA, name: 'Sede A Deposit Review' },
        { id: branchB, companyId: companyB, name: 'Sede B Deposit Review' },
      ],
    });
    await prisma.customer.createMany({
      data: [
        { id: customerA, organizationId: org, operatingCompanyId: companyA, fullName: 'Cliente A', documentType: 'DNI', documentNumber: `A${randomUUID().slice(0, 7)}` },
        { id: customerB, organizationId: org, operatingCompanyId: companyB, fullName: 'Cliente B', documentType: 'DNI', documentNumber: `B${randomUUID().slice(0, 7)}` },
      ],
    });
    await prisma.vehicle.createMany({
      data: [
        { id: vehicleA, organizationId: org, operatingCompanyId: companyA, plate: `DA-${vehicleA.slice(0, 6)}`, brand: 'Toyota', model: 'Yaris' },
        { id: vehicleB, organizationId: org, operatingCompanyId: companyB, plate: `DB-${vehicleB.slice(0, 6)}`, brand: 'Honda', model: 'Fit' },
      ],
    });
    const rentalBase = { organizationId: org, status: 'ACTIVE' as const };
    await prisma.rental.createMany({
      data: [
        { id: rentalA, ...rentalBase, operatingCompanyId: companyA, branchId: branchA, customerId: customerA, vehicleId: vehicleA, createdBy: UID_A, updatedBy: UID_A },
        { id: rentalB, ...rentalBase, operatingCompanyId: companyB, branchId: branchB, customerId: customerB, vehicleId: vehicleB, createdBy: UID_B, updatedBy: UID_B },
      ],
    });
    const scheduledAt = new Date('2026-11-10T10:00:00.000Z');
    await prisma.rentalReturn.createMany({
      data: [
        { id: returnA, rentalId: rentalA, organizationId: org, operatingCompanyId: companyA, branchId: branchA, customerId: customerA, vehicleId: vehicleA, scheduledAt, createdBy: UID_A, updatedBy: UID_A },
        { id: returnB, rentalId: rentalB, organizationId: org, operatingCompanyId: companyB, branchId: branchB, customerId: customerB, vehicleId: vehicleB, scheduledAt, createdBy: UID_B, updatedBy: UID_B },
      ],
    });
  }, 90000);

  afterAll(async () => {
    if (db) await db.stop();
  });

  it('return_id es único: una devolución no admite dos revisiones previas', async () => {
    const first = await prisma.depositReview.create({ data: reviewData() });
    expect(first.returnId).toBe(returnA);
    expect(first.reviewed).toBe(false);

    await expect(prisma.depositReview.create({ data: reviewData() })).rejects.toMatchObject({ code: 'P2002' });

    expect(await prisma.depositReview.count({ where: { returnId: returnA } })).toBe(1);
  });

  it('la revisión de Empresa A no es visible desde el alcance de Empresa B', async () => {
    const ps = prisma as unknown as PrismaService;
    const repo = new PrismaReturnRepository(
      ps,
      new PrismaReturnDamagePersistence(ps),
      new PrismaImmobilizationChargePersistence(ps),
      new PrismaReturnEvidencePersistence(ps),
    );

    expect(await repo.findById(returnA, scopeB)).toBeNull();
    expect((await repo.findById(returnA, scopeA))?.id).toBe(returnA);

    const visibleToB = await prisma.depositReview.findMany({ where: { operatingCompanyId: companyB } });
    expect(visibleToB.map((r) => r.returnId)).not.toContain(returnA);
  });

  it('no se puede registrar una revisión con empresa/sede cruzadas (FK compuestas)', async () => {
    // Sede de la Empresa A con operatingCompanyId de la Empresa B: viola branch(id, companyId).
    await expect(
      prisma.depositReview.create({ data: reviewData({ returnId: returnB, operatingCompanyId: companyB, branchId: branchA, createdBy: UID_B, updatedBy: UID_B }) }),
    ).rejects.toMatchObject({ code: 'P2003' });

    // Empresa inexistente en la organización: viola company(id, organizationId).
    await expect(
      prisma.depositReview.create({ data: reviewData({ returnId: returnB, operatingCompanyId: randomUUID() }) }),
    ).rejects.toMatchObject({ code: 'P2003' });

    expect(await prisma.depositReview.count({ where: { returnId: returnB } })).toBe(0);
  });

  it('cada empresa tiene su propia revisión y al borrar la devolución se limpia en cascada (revisión y descuentos)', async () => {
    const reviewB = await prisma.depositReview.create({
      data: reviewData({ returnId: returnB, operatingCompanyId: companyB, branchId: branchB, createdBy: UID_B, updatedBy: UID_B }),
    });
    await prisma.depositManualDeduction.create({
      data: { organizationId: org, operatingCompanyId: companyB, returnId: returnB, reviewId: reviewB.id, type: 'LIMPIEZA', amount: '30.00', reason: 'Interior sucio', registeredBy: UID_B },
    });

    // A no se vio afectada por la revisión de B.
    expect((await prisma.depositReview.findUnique({ where: { returnId: returnA } }))?.operatingCompanyId).toBe(companyA);

    await prisma.rentalReturn.delete({ where: { id: returnB } });

    expect(await prisma.depositReview.count({ where: { returnId: returnB } })).toBe(0);
    expect(await prisma.depositManualDeduction.count({ where: { returnId: returnB } })).toBe(0);
    expect(await prisma.depositReview.count({ where: { returnId: returnA } })).toBe(1);
  });

  it('Fase 2 Ítem D: el repositorio de devoluciones persiste closed_by y closed_at al actualizar el cierre', async () => {
    const ps = prisma as unknown as PrismaService;
    const repo = new PrismaReturnRepository(
      ps,
      new PrismaReturnDamagePersistence(ps),
      new PrismaImmobilizationChargePersistence(ps),
      new PrismaReturnEvidencePersistence(ps),
    );

    const now = new Date('2026-11-10T12:00:00.000Z');
    const updated = await repo.update({
      id: returnA,
      scope: scopeA,
      expectedVersion: 1,
      status: 'CERRADA',
      closedAt: now,
      closedBy: UID_A,
      updatedBy: UID_A,
    });

    expect(updated.closedBy).toBe(UID_A);
    expect(updated.closedAt).toEqual(now);

    // Verificar persistencia directa en PostgreSQL
    const raw = await prisma.rentalReturn.findUnique({
      where: { id: returnA },
      select: { closedAt: true, closedBy: true, status: true },
    });
    expect(raw?.status).toBe('CERRADA');
    expect(raw?.closedBy).toBe(UID_A);
    expect(raw?.closedAt).toEqual(now);
  });
});
