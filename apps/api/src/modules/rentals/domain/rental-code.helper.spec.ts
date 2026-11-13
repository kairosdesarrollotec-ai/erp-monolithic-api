import { formatRentalCode } from './rental-code.helper';

describe('formatRentalCode (BR-EXP-005 / PN-VR-06)', () => {
  it('genera el código ALQ- con los primeros 8 caracteres en mayúsculas a partir de un UUID', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(formatRentalCode(uuid)).toBe('ALQ-123E4567');
  });

  it('respeta un código que ya comienza con ALQ-', () => {
    expect(formatRentalCode('ALQ-1203')).toBe('ALQ-1203');
    expect(formatRentalCode('ALQ-ABCD1234')).toBe('ALQ-ABCD1234');
  });

  it('maneja strings sin guiones tomando los primeros 8 caracteres', () => {
    expect(formatRentalCode('abcdef123456')).toBe('ALQ-ABCDEF12');
  });

  it('devuelve cadena vacía si el id es nulo, indefinido o vacío', () => {
    expect(formatRentalCode(null)).toBe('');
    expect(formatRentalCode(undefined)).toBe('');
    expect(formatRentalCode('')).toBe('');
    expect(formatRentalCode('   ')).toBe('');
  });
});
