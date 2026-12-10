import { missingRequiredDocuments, requiredDocumentsFor } from './required-documents';

describe('missingRequiredDocuments - extranjero (CR-08 / H-X1: pasaporte obligatorio, CE opcional)', () => {
  const customer = { countryEntryDate: new Date('2026-10-01T00:00:00Z') };
  const base = { driverLicenseValid: true, addressOrStayProofValid: true };

  it('con solo pasaporte validado el set esta completo', () => {
    expect(missingRequiredDocuments('EXTRANJERO', { ...base, passportValid: true }, customer)).toEqual([]);
  });

  it('con solo carne de extranjeria validado el set esta completo', () => {
    expect(missingRequiredDocuments('EXTRANJERO', { ...base, foreignerCardValid: true }, customer)).toEqual([]);
  });

  it('H-X1: sin pasaporte ni CE solo reporta PASAPORTE porque CE es opcional (requerido: false)', () => {
    const missing = missingRequiredDocuments('EXTRANJERO', base, customer).map((d) => d.code);
    expect(missing).toEqual(['PASAPORTE']);
    const ce = requiredDocumentsFor('EXTRANJERO').find((d) => d.code === 'CARNE_EXTRANJERIA');
    expect(ce?.requerido).toBe(false);
    expect(ce?.tipo).toBe('archivo');
  });

  it('la fecha de ingreso sigue siendo obligatoria', () => {
    const missing = missingRequiredDocuments('EXTRANJERO', { ...base, passportValid: true }, {}).map((d) => d.code);
    expect(missing).toEqual(['FECHA_INGRESO']);
  });

  it('peruano: sin cambios (DNI, licencia y recibo)', () => {
    expect(missingRequiredDocuments('PERUANO', {}, {}).map((d) => d.code)).toEqual(['DNI', 'LICENCIA_CONDUCIR', 'RECIBO_AGUA_LUZ']);
  });
});
