import { resolveOperationalPerformedBy } from './operational-performed-by';

describe('resolveOperationalPerformedBy', () => {
  it.each(['RENTAL', 'ENTREGA', 'RETURN', 'DEVOLUCION', ' return '])(
    'guarda el uid autenticado cuando el registro viene de un checklist (%s)',
    (processType) => {
      expect(resolveOperationalPerformedBy('operador', processType, 'uid-123')).toBe('uid-123');
    },
  );

  it('conserva el nombre escrito en el modal de Flota (sin processType)', () => {
    expect(resolveOperationalPerformedBy('Carlos Mecánico', undefined, 'uid-123')).toBe('Carlos Mecánico');
  });

  it('conserva el nombre cuando el processType no es de un checklist', () => {
    expect(resolveOperationalPerformedBy('Carlos Mecánico', 'MANTENIMIENTO', 'uid-123')).toBe('Carlos Mecánico');
  });

  it('conserva el nombre si no hay uid', () => {
    expect(resolveOperationalPerformedBy('operador', 'RENTAL', '')).toBe('operador');
  });
});
