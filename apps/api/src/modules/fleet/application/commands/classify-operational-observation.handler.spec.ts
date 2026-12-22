import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ClassifyOperationalObservationHandler } from './classify-operational-observation.handler';
import { ClassifyOperationalObservationCommand } from './classify-operational-observation.command';
import { BRANCH, COMPANY, ORG, buildFleetAccessService } from '../../testing/fleet-test-fixtures';

describe('ClassifyOperationalObservationHandler', () => {
  const validRecord = {
    id: 'rec-rio-1',
    vehicleId: 'veh-1',
    formatType: 'FORMATO_05_RIO',
    observationStatus: 'PENDIENTE',
    severityGrade: 'PENDIENTE_CLASIFICAR',
    operatingCompanyId: COMPANY,
  };

  const createPrismaMock = (record: any = validRecord) => ({
    vehicleOperationalRecord: {
      findFirst: jest.fn().mockResolvedValue(record),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...record, ...data })),
    },
  });

  const auditMock = { recordFleetEvent: jest.fn().mockResolvedValue(undefined) };
  const command = (severityGrade: string, id = 'rec-rio-1') =>
    new ClassifyOperationalObservationCommand('uid-gerente', COMPANY, BRANCH, id, severityGrade);

  beforeEach(() => auditMock.recordFleetEvent.mockClear());

  it.each(['LEVE', 'MODERADA', 'GRAVE'])('permite a GERENCIA clasificar un RIO pendiente como %s y lo audita', async (grade) => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock();
    const handler = new ClassifyOperationalObservationHandler(access, prisma as any, auditMock as any);

    const result = await handler.execute(command(grade));

    expect(result.severityGrade).toBe(grade);
    expect(prisma.vehicleOperationalRecord.update).toHaveBeenCalledWith({
      where: { id: 'rec-rio-1' },
      data: { severityGrade: grade },
    });
    expect(auditMock.recordFleetEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        actorUserId: 'uid-gerente',
        vehicleId: 'veh-1',
        action: 'OPERATIONAL_OBSERVATION_CLASSIFIED',
        changes: expect.objectContaining({ previousSeverityGrade: 'PENDIENTE_CLASIFICAR', severityGrade: grade }),
      }),
    );
  });

  it('no escribe ni audita si la gravedad ya es la pedida', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const prisma = createPrismaMock({ ...validRecord, severityGrade: 'LEVE' });
    const handler = new ClassifyOperationalObservationHandler(access, prisma as any, auditMock as any);

    const result = await handler.execute(command('LEVE'));

    expect(result.severityGrade).toBe('LEVE');
    expect(prisma.vehicleOperationalRecord.update).not.toHaveBeenCalled();
    expect(auditMock.recordFleetEvent).not.toHaveBeenCalled();
  });

  it('rechaza una gravedad que no es LEVE, MODERADA ni GRAVE', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const handler = new ClassifyOperationalObservationHandler(access, createPrismaMock() as any, auditMock as any);

    await expect(handler.execute(command('PENDIENTE_CLASIFICAR'))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza si la ficha no es un RIO o ya fue subsanada', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const notRio = new ClassifyOperationalObservationHandler(
      access,
      createPrismaMock({ ...validRecord, formatType: 'FORMATO_01_FIVI' }) as any,
      auditMock as any,
    );
    await expect(notRio.execute(command('LEVE'))).rejects.toBeInstanceOf(BadRequestException);

    const done = new ClassifyOperationalObservationHandler(
      access,
      createPrismaMock({ ...validRecord, observationStatus: 'SUBSANADA' }) as any,
      auditMock as any,
    );
    await expect(done.execute(command('LEVE'))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('responde 404 si la ficha no existe', async () => {
    const { access } = buildFleetAccessService('GERENCIA');
    const handler = new ClassifyOperationalObservationHandler(access, createPrismaMock(null) as any, auditMock as any);

    await expect(handler.execute(command('LEVE'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza a un rol sin permiso de subsanar (CAMPO)', async () => {
    const { access } = buildFleetAccessService('CAMPO');
    const prisma = createPrismaMock();
    const handler = new ClassifyOperationalObservationHandler(access, prisma as any, auditMock as any);

    await expect(handler.execute(command('LEVE'))).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.vehicleOperationalRecord.update).not.toHaveBeenCalled();
  });
});
