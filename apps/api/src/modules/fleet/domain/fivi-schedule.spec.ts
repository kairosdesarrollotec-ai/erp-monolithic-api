import { computeNextFiviDueDate, fiviBlockingStartsAt } from './fivi-schedule';

// Lima = UTC-5. 2026-12-14 es lunes.
const lima = (iso: string) => new Date(`${iso}-05:00`);

describe('FIVI: lunes, miércoles y viernes hasta las 16:00 (Lima)', () => {
  it('registrada el lunes -> el siguiente vencimiento es el miércoles 16:00', () => {
    expect(computeNextFiviDueDate(lima('2026-12-14T10:00:00')).toISOString()).toBe('2026-12-16T21:00:00.000Z');
  });

  it('registrada el miércoles -> el viernes 16:00', () => {
    expect(computeNextFiviDueDate(lima('2026-12-16T15:30:00')).toISOString()).toBe('2026-12-18T21:00:00.000Z');
  });

  it('registrada el viernes -> el lunes siguiente 16:00', () => {
    expect(computeNextFiviDueDate(lima('2026-12-18T09:00:00')).toISOString()).toBe('2026-12-21T21:00:00.000Z');
  });

  it('registrada martes, sábado o domingo -> el siguiente día de FIVI', () => {
    expect(computeNextFiviDueDate(lima('2026-12-15T09:00:00')).toISOString()).toBe('2026-12-16T21:00:00.000Z');
    expect(computeNextFiviDueDate(lima('2026-12-19T09:00:00')).toISOString()).toBe('2026-12-21T21:00:00.000Z');
    expect(computeNextFiviDueDate(lima('2026-12-20T09:00:00')).toISOString()).toBe('2026-12-21T21:00:00.000Z');
  });

  it('usa el día de Lima y no el de UTC (lunes 22:00 Lima ya es martes en UTC)', () => {
    expect(computeNextFiviDueDate(lima('2026-12-14T22:00:00')).toISOString()).toBe('2026-12-16T21:00:00.000Z');
  });

  it('el bloqueo empieza al inicio del día siguiente al vencimiento', () => {
    const due = lima('2026-12-16T16:00:00');
    expect(fiviBlockingStartsAt(due).toISOString()).toBe('2026-12-17T05:00:00.000Z');
    // A las 23:59 Lima del mismo día todavía no hay bloqueo; a las 00:00 del jueves sí.
    expect(lima('2026-12-16T23:59:59').getTime()).toBeLessThan(fiviBlockingStartsAt(due).getTime());
    expect(lima('2026-12-17T00:00:00').getTime()).toBeGreaterThanOrEqual(fiviBlockingStartsAt(due).getTime());
  });
});
