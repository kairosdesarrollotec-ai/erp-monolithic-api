import {
  hasVehicleTemplateData,
  normalizeVehicleTemplateData,
  pickVehicleTemplateData,
} from './vehicle-template-data';

describe('vehicle-template-data', () => {
  it('recorta textos y pasa serie, motor y codigo interno a mayusculas', () => {
    const result = normalizeVehicleTemplateData({
      chassisSerial: ' jtfhx02p100123456 ',
      engineNumber: ' 1kd-123 ',
      bodyType: ' Camioneta pickup ',
      internalCode: ' v3 ',
      initialOdometerKm: 15250,
      washPrice: 25,
    });
    expect(result).toEqual({
      chassisSerial: 'JTFHX02P100123456',
      engineNumber: '1KD-123',
      bodyType: 'Camioneta pickup',
      internalCode: 'V3',
      initialOdometerKm: 15250,
      washPrice: 25,
    });
  });

  it('deja los textos vacios como null y respeta undefined (no cambia)', () => {
    const result = normalizeVehicleTemplateData({ bodyType: '   ', kmPerDay: undefined });
    expect(result).toEqual({ bodyType: null });
    expect('kmPerDay' in result).toBe(false);
  });

  it('sin datos devuelve un objeto vacio', () => {
    expect(normalizeVehicleTemplateData(undefined)).toEqual({});
  });

  it('hasVehicleTemplateData detecta si hay algun dato informado', () => {
    expect(hasVehicleTemplateData(undefined)).toBe(false);
    expect(hasVehicleTemplateData({})).toBe(false);
    expect(hasVehicleTemplateData({ kmPenaltyPerKm: 0 })).toBe(true);
  });

  it('pickVehicleTemplateData extrae solo los campos de plantilla del cuerpo', () => {
    const body = { brand: 'X', chassisSerial: 'ABC', kmPerDay: 200 } as never;
    expect(pickVehicleTemplateData(body)).toEqual({ chassisSerial: 'ABC', kmPerDay: 200 });
  });
});
