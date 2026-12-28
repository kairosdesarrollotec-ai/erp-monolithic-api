import { findFiviStructureErrors, FIVI_KIT_KEYS, FIVI_YES_NO_QUESTION_KEYS, FIVI_NUMERIC_FIELDS, isFiviNewFormat } from './fivi-structure';

const validData = (): Record<string, unknown> => ({
  horaInicioInspeccion: '09:00',
  ...Object.fromEntries(FIVI_KIT_KEYS.map((k) => [k, 'SI'])),
  ...Object.fromEntries(FIVI_YES_NO_QUESTION_KEYS.map((k) => [k, 'NO'])),
  ...Object.fromEntries(FIVI_NUMERIC_FIELDS.map((f) => [f.key, 32])),
  nivelCombustible: 'Medio',
  fraccionTanque: '1/2',
  llavesBasicasNumeros: '1, 2',
  observacionesComponentes: {},
});

describe('findFiviStructureErrors (PRUEBA)', () => {
  it('payload nuevo válido pasa', () => {
    expect(isFiviNewFormat(validData())).toBe(true);
    expect(findFiviStructureErrors(validData())).toEqual([]);
  });

  it('payload antiguo sin horaInicioInspeccion no se considera formato nuevo', () => {
    expect(isFiviNewFormat({ motorEnciende: 'SI' })).toBe(false);
  });

  it.each([...FIVI_KIT_KEYS, ...FIVI_YES_NO_QUESTION_KEYS])('respuesta inválida en %s falla', (key) => {
    const data = { ...validData(), [key]: 'TAL VEZ' };
    expect(findFiviStructureErrors(data)).toContain(key);
    const missing = validData();
    delete missing[key];
    expect(findFiviStructureErrors(missing)).toContain(key);
  });

  it.each(FIVI_NUMERIC_FIELDS.map((f) => f.key))('%s no numérico, vacío o negativo falla', (key) => {
    for (const bad of ['abc', '', -1, undefined, null, NaN]) {
      expect(findFiviStructureErrors({ ...validData(), [key]: bad })).toContain(key);
    }
    expect(findFiviStructureErrors({ ...validData(), [key]: '0' })).toEqual([]);
  });

  it('nivelCombustible y fraccionTanque vacíos fallan', () => {
    expect(findFiviStructureErrors({ ...validData(), nivelCombustible: ' ' })).toEqual(['nivelCombustible']);
    expect(findFiviStructureErrors({ ...validData(), fraccionTanque: undefined })).toEqual(['fraccionTanque']);
  });

  it('números de llaves: obligatorios solo si llavesBasicas es SI', () => {
    expect(findFiviStructureErrors({ ...validData(), llavesBasicasNumeros: '' })).toEqual(['llavesBasicasNumeros']);
    expect(findFiviStructureErrors({ ...validData(), llavesBasicas: 'NO', llavesBasicasNumeros: '' })).toEqual([]);
  });
});
