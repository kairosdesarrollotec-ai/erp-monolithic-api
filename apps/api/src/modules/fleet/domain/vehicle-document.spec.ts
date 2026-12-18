import {
  calendarDaysBetween,
  computeDocumentStatus,
  expiredDocumentMessage,
  isValidExpiryDateString,
  isVehicleDocumentObjectUrlOwned,
  summarizeDocumentRows,
  summarizeDocumentStatuses,
} from './vehicle-document';
import { alertThresholdFor } from '../application/services/vehicle-document-expiry-alert.service';

const TODAY = '2026-12-18';

describe('computeDocumentStatus (hoy en Lima)', () => {
  it.each([
    ['sin documento cargado', false, null, 'FALTANTE', null],
    ['documento sin fecha (tarjeta de propiedad)', true, null, 'VIGENTE', null],
    ['vence hoy (aún vigente, por vencer)', true, '2026-12-18', 'POR_VENCER', 0],
    ['vence mañana', true, '2026-12-19', 'POR_VENCER', 1],
    ['vence en 30 días (límite por vencer)', true, '2027-01-17', 'POR_VENCER', 30],
    ['vence en 31 días', true, '2027-01-18', 'VIGENTE', 31],
    ['venció ayer', true, '2026-12-17', 'VENCIDO', -1],
    ['venció hace un año', true, '2025-12-18', 'VENCIDO', -365],
  ])('%s', (_name, hasDocument, expiresAt, status, days) => {
    expect(computeDocumentStatus(hasDocument as boolean, expiresAt as string | null, TODAY)).toEqual({
      status,
      daysToExpire: days,
    });
  });

  it('calendarDaysBetween cruza fin de mes y de año', () => {
    expect(calendarDaysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(calendarDaysBetween('2027-01-02', '2026-12-30')).toBe(-3);
  });
});

describe('resumen documentsStatus', () => {
  it('VENCIDO manda sobre todo, luego POR_VENCER, luego INCOMPLETO, luego AL_DIA', () => {
    expect(summarizeDocumentStatuses(['VIGENTE', 'FALTANTE', 'VENCIDO'])).toBe('VENCIDO');
    expect(summarizeDocumentStatuses(['VIGENTE', 'FALTANTE', 'POR_VENCER'])).toBe('POR_VENCER');
    expect(summarizeDocumentStatuses(['VIGENTE', 'FALTANTE', 'VIGENTE'])).toBe('INCOMPLETO');
    expect(summarizeDocumentStatuses(['VIGENTE', 'VIGENTE', 'VIGENTE'])).toBe('AL_DIA');
  });

  it('sin filas: INCOMPLETO (faltan los 3 tipos, no bloquea)', () => {
    expect(summarizeDocumentRows([], TODAY)).toBe('INCOMPLETO');
  });

  it('los 3 tipos cargados y vigentes: AL_DIA', () => {
    expect(
      summarizeDocumentRows(
        [
          { type: 'PROPERTY_CARD', expiresAt: null },
          { type: 'SOAT', expiresAt: new Date('2027-06-01T00:00:00Z') },
          { type: 'TECHNICAL_REVIEW', expiresAt: new Date('2027-06-01T00:00:00Z') },
        ],
        TODAY,
      ),
    ).toBe('AL_DIA');
  });

  it('un SOAT vencido con otro tipo faltante: VENCIDO (no INCOMPLETO)', () => {
    expect(summarizeDocumentRows([{ type: 'SOAT', expiresAt: new Date('2026-12-17T00:00:00Z') }], TODAY)).toBe('VENCIDO');
  });
});

describe('validaciones', () => {
  it('fecha de vencimiento: formato, calendario real y año 2000–2100', () => {
    expect(isValidExpiryDateString('2026-12-18')).toBe(true);
    expect(isValidExpiryDateString('2020-01-01')).toBe(true); // fecha pasada permitida
    expect(isValidExpiryDateString('2026-02-30')).toBe(false);
    expect(isValidExpiryDateString('18/12/2026')).toBe(false);
    expect(isValidExpiryDateString('1999-12-31')).toBe(false);
    expect(isValidExpiryDateString('2101-01-01')).toBe(false);
    expect(isValidExpiryDateString(undefined)).toBe(false);
  });

  it('el objectUrl debe pertenecer a la carpeta de ese vehículo y empresa', () => {
    const ok = 'https://storage.googleapis.com/b/vehicle-documents/co-1/veh-1/soat-abc.pdf?X-Goog-Signature=1';
    expect(isVehicleDocumentObjectUrlOwned(ok, 'co-1', 'veh-1')).toBe(true);
    expect(isVehicleDocumentObjectUrlOwned(ok, 'co-2', 'veh-1')).toBe(false);
    expect(isVehicleDocumentObjectUrlOwned(ok, 'co-1', 'veh-2')).toBe(false);
    expect(isVehicleDocumentObjectUrlOwned('https://evil.test/x.pdf', 'co-1', 'veh-1')).toBe(false);
  });

  it('mensaje de bloqueo en español con fecha dd/mm/aaaa', () => {
    expect(expiredDocumentMessage('SOAT', new Date('2026-12-10T00:00:00Z'))).toBe(
      'SOAT vencido el 10/12/2026: no se puede entregar el vehículo',
    );
    expect(expiredDocumentMessage('TECHNICAL_REVIEW', new Date('2026-01-05T00:00:00Z'))).toBe(
      'Revisión técnica vencido el 05/01/2026: no se puede entregar el vehículo',
    );
  });
});

describe('alertThresholdFor (30, 15, 7 y el día que vence)', () => {
  it.each([
    [31, null],
    [30, 30],
    [16, 30],
    [15, 15],
    [8, 15],
    [7, 7],
    [1, 7],
    [0, 0],
    [-1, null],
  ])('faltan %i días -> umbral %p', (days, expected) => {
    expect(alertThresholdFor(days)).toBe(expected);
  });
});
