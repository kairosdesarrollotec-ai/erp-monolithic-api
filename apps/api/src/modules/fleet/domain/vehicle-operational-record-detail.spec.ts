import { deriveOperationalRecordDetail } from './vehicle-operational-record-detail';

describe('deriveOperationalRecordDetail', () => {
  it('prioriza observations top-level', () => {
    expect(deriveOperationalRecordDetail('FORMATO_07_RLV', 'Lavado completo', { tipoLimpieza: 'X' })).toBe('Lavado completo');
  });
  it('RLV sin observaciones usa tipo y costo', () => {
    expect(deriveOperationalRecordDetail('FORMATO_07_RLV', null, { tipoLimpieza: 'Interior', costo: 15, observaciones: '' })).toBe(
      'Interior - S/ 15.00',
    );
  });
  it('Mantenimiento usa motivoIngreso y si falta tipo, taller y costo', () => {
    expect(deriveOperationalRecordDetail('FORMATO_09_MANTENIMIENTO', null, { motivoIngreso: 'Cambio de aceite' })).toBe('Cambio de aceite');
    expect(
      deriveOperationalRecordDetail('FORMATO_09_MANTENIMIENTO', null, {
        motivoIngreso: '  ',
        tipoMantenimiento: 'P',
        nombreTaller: 'Taller Lima',
        costoTotal: 250,
      }),
    ).toBe('P - Taller Lima - S/ 250.00');
  });
  it('devuelve null cuando no hay información', () => {
    expect(deriveOperationalRecordDetail('FORMATO_07_RLV', null, {})).toBeNull();
    expect(deriveOperationalRecordDetail('FORMATO_01_FIVI', undefined, undefined)).toBeNull();
  });
});
