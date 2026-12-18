import { currentFiviAlertSlot } from './fivi-alert-windows';

// Lima = UTC-5. 2026-12-14 es lunes.
const lima = (iso: string) => new Date(`${iso}-05:00`);

describe('Avisos de FIVI: 08:00, 12:00 y 15:40 (Lima) en lunes, miércoles y viernes', () => {
  it('antes de las 08:00 no hay aviso', () => {
    expect(currentFiviAlertSlot(lima('2026-12-14T07:59:00'))).toBeNull();
  });

  it('a las 08:00 sale el primer aviso', () => {
    expect(currentFiviAlertSlot(lima('2026-12-14T08:00:00'))).toEqual({ dayLima: '2026-12-14', time: '08:00', isLast: false });
    expect(currentFiviAlertSlot(lima('2026-12-14T11:59:00'))?.time).toBe('08:00');
  });

  it('a las 12:00 sale el segundo aviso', () => {
    expect(currentFiviAlertSlot(lima('2026-12-16T12:05:00'))).toEqual({ dayLima: '2026-12-16', time: '12:00', isLast: false });
  });

  it('a las 15:40 sale el último aviso, 20 minutos antes del corte', () => {
    expect(currentFiviAlertSlot(lima('2026-12-18T15:40:00'))).toEqual({ dayLima: '2026-12-18', time: '15:40', isLast: true });
    expect(currentFiviAlertSlot(lima('2026-12-18T15:59:59'))?.isLast).toBe(true);
  });

  it('desde las 16:00 ya no hay avisos', () => {
    expect(currentFiviAlertSlot(lima('2026-12-14T16:00:00'))).toBeNull();
    expect(currentFiviAlertSlot(lima('2026-12-14T20:00:00'))).toBeNull();
  });

  it('martes, jueves, sábado y domingo no hay avisos', () => {
    for (const day of ['15', '17', '19', '20']) {
      expect(currentFiviAlertSlot(lima(`2026-12-${day}T12:00:00`))).toBeNull();
    }
  });

  it('usa el día de Lima y no el de UTC (lunes 21:00 Lima ya es martes en UTC)', () => {
    expect(currentFiviAlertSlot(lima('2026-12-14T21:00:00'))).toBeNull();
    expect(currentFiviAlertSlot(lima('2026-12-14T09:00:00'))?.dayLima).toBe('2026-12-14');
  });
});
