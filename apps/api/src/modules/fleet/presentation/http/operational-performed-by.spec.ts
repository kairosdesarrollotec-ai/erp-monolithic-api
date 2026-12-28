import { resolveOperationalPerformedBy, withTypedResponsable } from './operational-performed-by';

describe('resolveOperationalPerformedBy', () => {
  it.each([undefined, 'RENTAL', 'ENTREGA', 'RETURN', 'DEVOLUCION', 'MANTENIMIENTO', ' return '])(
    'guarda siempre el uid autenticado (processType=%s)',
    (processType) => {
      expect(resolveOperationalPerformedBy('Carlos Mecánico', processType, 'uid-123')).toBe('uid-123');
    },
  );

  it('conserva el valor recibido si no hay uid', () => {
    expect(resolveOperationalPerformedBy('operador', 'RENTAL', '')).toBe('operador');
  });
});

describe('withTypedResponsable', () => {
  it('guarda el nombre escrito en data.responsable', () => {
    expect(withTypedResponsable({ a: 1 }, ' Carlos Mecánico ')).toEqual({ a: 1, responsable: 'Carlos Mecánico' });
  });

  it('no pisa un responsable ya enviado en data', () => {
    expect(withTypedResponsable({ responsable: 'Ana' }, 'Carlos')).toEqual({ responsable: 'Ana' });
  });

  it('tolera data y nombre ausentes', () => {
    expect(withTypedResponsable(undefined, undefined)).toEqual({});
  });
});
