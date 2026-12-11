import { ReservationHoldPurgeScheduler } from './reservation-hold-purge.scheduler';
import type { ReservationRepositoryPort } from '../../application/ports/reservation-repository.port';

describe('ReservationHoldPurgeScheduler (T5)', () => {
  const origFlag = process.env.RESERVATION_HOLD_PURGE_SCHEDULER;
  const origJest = process.env.JEST_WORKER_ID;

  afterEach(() => {
    if (origFlag === undefined) delete process.env.RESERVATION_HOLD_PURGE_SCHEDULER;
    else process.env.RESERVATION_HOLD_PURGE_SCHEDULER = origFlag;
    if (origJest === undefined) delete process.env.JEST_WORKER_ID;
    else process.env.JEST_WORKER_ID = origJest;
    jest.restoreAllMocks();
  });

  it('tick() invoca purgeExpiredHolds y retorna la cantidad depurada', async () => {
    const repo = { purgeExpiredHolds: jest.fn().mockResolvedValue(3) } as unknown as ReservationRepositoryPort;
    const scheduler = new ReservationHoldPurgeScheduler(repo);

    await expect(scheduler.tick()).resolves.toBe(3);
    expect(repo.purgeExpiredHolds).toHaveBeenCalledTimes(1);
  });

  it('tick() captura errores sin tumbar el proceso', async () => {
    const repo = { purgeExpiredHolds: jest.fn().mockRejectedValue(new Error('db down')) } as unknown as ReservationRepositoryPort;
    const scheduler = new ReservationHoldPurgeScheduler(repo);

    await expect(scheduler.tick()).resolves.toBe(0);
  });

  it('no inicia timer cuando RESERVATION_HOLD_PURGE_SCHEDULER=off o bajo Jest', () => {
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const repo = { purgeExpiredHolds: jest.fn().mockResolvedValue(0) } as unknown as ReservationRepositoryPort;
    const scheduler = new ReservationHoldPurgeScheduler(repo);

    process.env.RESERVATION_HOLD_PURGE_SCHEDULER = 'off';
    scheduler.onModuleInit();
    expect(setIntervalSpy).not.toHaveBeenCalled();
    scheduler.onModuleDestroy();
  });
});
