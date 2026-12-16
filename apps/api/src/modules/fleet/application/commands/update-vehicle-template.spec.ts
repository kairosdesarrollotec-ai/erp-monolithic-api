import { ForbiddenException } from '@nestjs/common';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { UpdateVehicleHandler } from './update-vehicle.handler';
import { UpdateVehicleCommand } from './update-vehicle.command';
import type { VehicleTemplateData } from '../../domain/vehicle-template-data';
import {
  BRANCH,
  COMPANY,
  ORG,
  buildFleetVehicle,
  buildFleetVehicleRepository,
  buildFleetAccessService,
} from '../../testing/fleet-test-fixtures';
import type { WorkerRole } from '../../../users/domain/worker-role';

const buildAudit = () =>
  ({ recordFleetEvent: jest.fn().mockResolvedValue(undefined) }) as unknown as jest.Mocked<AuditEventRepositoryPort>;

const commandWith = (templateData?: VehicleTemplateData) =>
  new UpdateVehicleCommand(
    'uid-1', 'veh-1', COMPANY, BRANCH, 'Toyota', 'Hilux', 2024, 'Blanco', 'PICKUP', 250, 500, 5, 4.5,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, 50, undefined, undefined, undefined,
    templateData,
  );

describe('UpdateVehicleHandler - datos de plantilla del contrato (#64/#79)', () => {
  const run = async (role: WorkerRole, templateData?: VehicleTemplateData) => {
    const repository = buildFleetVehicleRepository(buildFleetVehicle());
    const { access } = buildFleetAccessService(role);
    const audit = buildAudit();
    const handler = new UpdateVehicleHandler(repository, access, audit);
    const promise = handler.execute(commandWith(templateData));
    return { repository, audit, promise };
  };

  it('Gerencia guarda los datos normalizados y la auditoria registra el diff', async () => {
    const { repository, audit, promise } = await run('GERENCIA', {
      chassisSerial: ' jt123 ',
      internalCode: 'v3',
      initialOdometerKm: 15250,
      washPrice: 25,
    });
    await promise;
    expect(repository.update).toHaveBeenCalledWith(
      'veh-1',
      { organizationId: ORG, operatingCompanyId: COMPANY },
      expect.objectContaining({ chassisSerial: 'JT123', internalCode: 'V3', initialOdometerKm: 15250, washPrice: 25 }),
    );
    const event = audit.recordFleetEvent.mock.calls[0][0];
    expect(event.changes).toEqual(
      expect.objectContaining({
        chassisSerial: { from: null, to: 'JT123' },
        internalCode: { from: null, to: 'V3' },
      }),
    );
  });

  it('un rol de Campo no puede cambiar los datos de plantilla (403)', async () => {
    const { promise } = await run('CAMPO', { engineNumber: 'ABC' });
    await expect(promise).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('Campo puede seguir editando el vehiculo si no toca los datos de plantilla', async () => {
    const { repository, promise } = await run('CAMPO');
    await promise;
    expect(repository.update).toHaveBeenCalled();
  });

  it('Campo que reenvia los mismos valores ya guardados no necesita permiso de Gerencia', async () => {
    const repository = buildFleetVehicleRepository(buildFleetVehicle({ chassisSerial: 'JT123' }));
    const { access } = buildFleetAccessService('CAMPO');
    const handler = new UpdateVehicleHandler(repository, access, buildAudit());
    await expect(handler.execute(commandWith({ chassisSerial: 'jt123' }))).resolves.toBeDefined();
  });
});
