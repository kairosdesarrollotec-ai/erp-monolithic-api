import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SubsanateOperationalObservationHandler } from './subsanate-operational-observation.handler';
import { SubsanateOperationalObservationCommand } from './subsanate-operational-observation.command';
import { BRANCH, COMPANY, ORG, buildFleetAccessService } from '../../testing/fleet-test-fixtures';

describe('SubsanateOperationalObservationHandler', () => {
  const clock = { now: () => new Date('2026-11-20T15:00:00Z') };

  const validRecord = {
    id: 'rec-rio-1',
    vehicleId: 'veh-1',
    formatType: 'FORMATO_05_RIO',
    observationStatus: 'PENDIENTE',
    operatingCompanyId: COMPANY,
    observations: 'Parachoques rajado',
  };

  const createPrismaMock = (record: any = validRecord, employeeName: string | null = 'Gerente Operaciones') => ({
    vehicleOperationalRecord: {
      findFirst: jest.fn().mockResolvedValue(record),
      update: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          ...record,
          ...data,
        }),
      ),
    },
    employee: {
      findFirst: jest.fn().mockResolvedValue(employeeName ? { fullName: employeeName } : null),
    },
  });

  const auditMock = {
    recordFleetEvent: jest.fn().mockResolvedValue(undefined),
  };

  it('permite a GERENCIA subsanar una observación de Formato 05 (RIO) y audita con nombre y acción', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock();
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    const result = await handler.execute(
      new SubsanateOperationalObservationCommand(
        'uid-gerente',
        COMPANY,
        BRANCH,
        'rec-rio-1',
        'Se envió al taller autorizado y se reparó la fisura',
        'Carlos Gerente',
      ),
    );

    expect(result.id).toBe('rec-rio-1');
    expect(result.observationStatus).toBe('SUBSANADA');
    expect(result.subsanacionAction).toBe('Se envió al taller autorizado y se reparó la fisura');
    expect(result.subsanatedBy).toBe('uid-gerente');
    // No confía en el actorName enviado por el navegador ('Carlos Gerente'); usa la ficha del actor
    expect(result.subsanatedByName).toBe('Gerente Operaciones');
    expect(result.subsanatedAt).toEqual(clock.now());

    expect(prisma.vehicleOperationalRecord.update).toHaveBeenCalledWith({
      where: { id: 'rec-rio-1' },
      data: {
        observationStatus: 'SUBSANADA',
        subsanacionAction: 'Se envió al taller autorizado y se reparó la fisura',
        subsanatedBy: 'uid-gerente',
        subsanatedByName: 'Gerente Operaciones',
        subsanatedAt: clock.now(),
      },
    });

    expect(auditMock.recordFleetEvent).toHaveBeenCalledWith({
      organizationId: ORG,
      actorUserId: 'uid-gerente',
      vehicleId: 'veh-1',
      action: 'OPERATIONAL_OBSERVATION_SUBSANATED',
      changes: {
        detail: 'Observación de Formato 05 (RIO) subsanada · Se envió al taller autorizado y se reparó la fisura',
        subsanacionAction: 'Se envió al taller autorizado y se reparó la fisura',
        subsanatedByEmail: null,
        subsanatedByName: 'Gerente Operaciones',
        subsanatedAt: clock.now().toISOString(),
      },
    });
  });

  it('permite a PLATFORM_ADMIN subsanar la observación resolviendo nombre de empleado si no viene actorName', async () => {
    const { access } = buildFleetAccessService('PLATFORM_ADMIN');
    const prisma = createPrismaMock(validRecord, 'Ana Administradora');
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    const result = await handler.execute(
      new SubsanateOperationalObservationCommand(
        'uid-admin',
        COMPANY,
        BRANCH,
        'rec-rio-1',
        'Subsanado por administración de plataforma',
      ),
    );

    expect(result.observationStatus).toBe('SUBSANADA');
    expect(result.subsanatedBy).toBe('uid-admin');
    expect(result.subsanatedByName).toBe('Ana Administradora');
    expect(auditMock.recordFleetEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: expect.objectContaining({
          detail: 'Observación de Formato 05 (RIO) subsanada · Subsanado por administración de plataforma',
        }),
      }),
    );
  });

  it('usa «Usuario no identificado» (sin fragmento de uid) si no existe ficha ni resolvedor', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock(validRecord, null);
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    const result = await handler.execute(
      new SubsanateOperationalObservationCommand(
        'uid-desconocido',
        COMPANY,
        BRANCH,
        'rec-rio-1',
        'Subsanación de respaldo sin ficha',
      ),
    );
    expect(result.subsanatedBy).toBe('uid-desconocido');
    expect(result.subsanatedByEmail).toBeNull();
    expect(result.subsanatedByName).toBe('Usuario no identificado');
  });

  it('rechaza con ForbiddenException si el rol no es GERENCIA ni PLATFORM_ADMIN (ej. CAMPO)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = createPrismaMock();
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    await expect(
      handler.execute(
        new SubsanateOperationalObservationCommand(
          'uid-campo',
          COMPANY,
          BRANCH,
          'rec-rio-1',
          'Acción de campo',
        ),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('lanza NotFoundException si la ficha no existe en la empresa', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock(null);
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    await expect(
      handler.execute(
        new SubsanateOperationalObservationCommand(
          'uid-gerente',
          COMPANY,
          BRANCH,
          'rec-inexistente',
          'Acción',
        ),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('lanza BadRequestException si el formato no es FORMATO_05_RIO', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock({
      ...validRecord,
      formatType: 'FORMATO_01_FIVI',
    });
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    await expect(
      handler.execute(
        new SubsanateOperationalObservationCommand(
          'uid-gerente',
          COMPANY,
          BRANCH,
          'rec-fivi-1',
          'Acción',
        ),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('lanza BadRequestException si la observación ya estaba SUBSANADA', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock({
      ...validRecord,
      observationStatus: 'SUBSANADA',
    });
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    await expect(
      handler.execute(
        new SubsanateOperationalObservationCommand(
          'uid-gerente',
          COMPANY,
          BRANCH,
          'rec-rio-1',
          'Acción',
        ),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('lanza BadRequestException si la ficha no tiene observación pendiente (status null)', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock({
      ...validRecord,
      observationStatus: null,
    });
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    await expect(
      handler.execute(
        new SubsanateOperationalObservationCommand(
          'uid-gerente',
          COMPANY,
          BRANCH,
          'rec-rio-1',
          'Acción',
        ),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('lanza BadRequestException si subsanacionAction está vacía', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock();
    const handler = new SubsanateOperationalObservationHandler(access, prisma as any, clock, auditMock as any);

    await expect(
      handler.execute(
        new SubsanateOperationalObservationCommand(
          'uid-gerente',
          COMPANY,
          BRANCH,
          'rec-rio-1',
          '   ',
        ),
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
