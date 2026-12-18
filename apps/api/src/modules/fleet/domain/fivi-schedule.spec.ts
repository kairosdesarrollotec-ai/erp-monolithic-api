import { computeFiviStatus, computeNextFiviDueDate, fiviBlockingStartsAt } from './fivi-schedule';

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

  it('el bloqueo empieza en el corte (16:00 Lima del mismo día): antes no bloquea, desde el corte sí', () => {
    const due = lima('2026-12-16T16:00:00');
    expect(fiviBlockingStartsAt(due).toISOString()).toBe('2026-12-16T21:00:00.000Z');
    expect(lima('2026-12-16T15:59:59').getTime()).toBeLessThan(fiviBlockingStartsAt(due).getTime());
    expect(lima('2026-12-16T16:00:00').getTime()).toBeGreaterThanOrEqual(fiviBlockingStartsAt(due).getTime());
    expect(lima('2026-12-16T23:59:59').getTime()).toBeGreaterThanOrEqual(fiviBlockingStartsAt(due).getTime());
  });
});

describe('computeFiviStatus (estado informativo del FIVI en la lista de vehículos)', () => {
  it('sin registro -> SIN_REGISTRO y fiviDueAt null', () => {
    expect(computeFiviStatus(null, lima('2026-12-16T10:00:00'))).toEqual({ fiviDueAt: null, fiviStatus: 'SIN_REGISTRO' });
  });

  it('registrado el lunes, el martes -> AL_DIA (vence el miércoles)', () => {
    const r = computeFiviStatus(lima('2026-12-14T10:00:00'), lima('2026-12-15T10:00:00'));
    expect(r.fiviStatus).toBe('AL_DIA');
    expect(r.fiviDueAt?.toISOString()).toBe('2026-12-16T21:00:00.000Z');
  });

  it('el día de vencimiento antes de las 16:00 -> VENCE_HOY', () => {
    expect(computeFiviStatus(lima('2026-12-14T10:00:00'), lima('2026-12-16T00:00:00')).fiviStatus).toBe('VENCE_HOY');
    expect(computeFiviStatus(lima('2026-12-14T10:00:00'), lima('2026-12-16T15:59:59')).fiviStatus).toBe('VENCE_HOY');
  });

  it('a las 16:00 en punto o después -> VENCIDO', () => {
    expect(computeFiviStatus(lima('2026-12-14T10:00:00'), lima('2026-12-16T16:00:00')).fiviStatus).toBe('VENCIDO');
    expect(computeFiviStatus(lima('2026-12-14T10:00:00'), lima('2026-12-17T09:00:00')).fiviStatus).toBe('VENCIDO');
  });

  it('registrado el viernes, el domingo -> AL_DIA y el lunes -> VENCE_HOY', () => {
    expect(computeFiviStatus(lima('2026-12-18T10:00:00'), lima('2026-12-20T10:00:00')).fiviStatus).toBe('AL_DIA');
    expect(computeFiviStatus(lima('2026-12-18T10:00:00'), lima('2026-12-21T08:00:00')).fiviStatus).toBe('VENCE_HOY');
  });
});
