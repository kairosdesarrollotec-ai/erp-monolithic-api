import { toInquiryResponse, toInquirySummaryResponse } from './inquiry.mapper';
import { buildInquiry, buildQuotation } from '../../testing/inquiry-test-fixtures';

describe('inquiry.mapper', () => {
  it('expone el contexto del viaje en el resumen (CONFLICT-CON-002: identidad del prospecto en Customer, no en Inquiry)', () => {
    const response = toInquirySummaryResponse(
      buildInquiry({ destination: 'Vilcashuaman', estimatedDays: 3, partySize: 4 }),
    );

    expect(response.destination).toBe('Vilcashuaman');
    expect(response.estimatedDays).toBe(3);
    expect(response.partySize).toBe(4);
  });

  it('una consulta LEGACY_STUB expone null en los datos que nunca se capturaron', () => {
    const response = toInquirySummaryResponse(
      buildInquiry({ dataOrigin: 'LEGACY_STUB', channel: null, destination: null, estimatedDays: null }),
    );

    expect(response).toEqual(
      expect.objectContaining({ dataOrigin: 'LEGACY_STUB', channel: null, destination: null }),
    );
  });

  it('el resumen (bandeja) no incluye historial; el detalle si', () => {
    const record = buildInquiry({ quotations: [buildQuotation()] });

    expect(toInquirySummaryResponse(record)).not.toHaveProperty('quotations');
    expect(toInquiryResponse(record).quotations).toHaveLength(1);
  });

  it('P-03 / O-54 / H-X1 / A1: requiredDocuments unificados con Paso 1 segun nacionalidad y tipo de documento', () => {
    expect(toInquiryResponse(buildInquiry({ customerNationality: 'PERUANO', customerDocumentType: 'RUC' })).requiredDocuments).toEqual([
      { code: 'FICHA_RUC', label: 'Ficha RUC o vigencia de poder', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['RUC_SHEET'], field: 'rucSheetValid' },
      { code: 'DNI_CONDUCTOR', label: 'DNI del conductor (anverso y reverso)', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, sides: ['FRONT', 'BACK'], uploadTypes: ['DRIVER_DNI_FRONT', 'DRIVER_DNI_BACK'], field: 'driverIdentityValid' },
      { code: 'LICENCIA_CONDUCIR', label: 'Licencia del conductor (anverso y reverso)', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, sides: ['FRONT', 'BACK'], uploadTypes: ['LICENSE_FRONT', 'LICENSE_BACK'], field: 'driverLicenseValid' },
      { code: 'ADENDA', label: 'Adenda de persona jurídica', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['ADDENDUM'], field: 'addendumValid' },
    ]);
    expect(toInquiryResponse(buildInquiry({ customerNationality: 'PERUANO', customerDocumentType: 'DNI' })).requiredDocuments).toEqual([
      { code: 'DNI', label: 'DNI (anverso y reverso)', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, sides: ['FRONT', 'BACK'], uploadTypes: ['DNI_FRONT', 'DNI_BACK'], field: 'identityDocumentValid' },
      { code: 'LICENCIA_CONDUCIR', label: 'Licencia de conducir (anverso y reverso)', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, sides: ['FRONT', 'BACK'], uploadTypes: ['LICENSE_FRONT', 'LICENSE_BACK'], field: 'driverLicenseValid' },
      { code: 'RECIBO_AGUA_LUZ', label: 'Recibo de servicio: agua, luz o gas', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['UTILITY_BILL'], field: 'addressOrStayProofValid' },
    ]);
    expect(toInquiryResponse(buildInquiry({ customerNationality: 'EXTRANJERO', customerDocumentType: 'PASAPORTE' })).requiredDocuments).toEqual([
      { code: 'PASAPORTE', label: 'Pasaporte', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['PASSPORT'], field: 'passportValid' },
      { code: 'LICENCIA_CONDUCIR', label: 'Licencia de conducir (anverso y reverso)', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, sides: ['FRONT', 'BACK'], uploadTypes: ['LICENSE_FRONT', 'LICENSE_BACK'], field: 'driverLicenseValid' },
      { code: 'CONSTANCIA_HOSPEDAJE', label: 'Constancia de hospedaje', kind: 'DOCUMENT', tipo: 'archivo', requerido: true, uploadTypes: ['LODGING_PROOF'], field: 'addressOrStayProofValid' },
      { code: 'FECHA_INGRESO', label: 'Fecha de ingreso al país', kind: 'DATA', tipo: 'dato', requerido: true, field: null },
      { code: 'CARNE_EXTRANJERIA', label: 'Carné de extranjería (CE)', kind: 'DOCUMENT', tipo: 'archivo', requerido: false, uploadTypes: ['FOREIGNER_CARD'], field: 'foreignerCardValid' },
    ]);
    expect(toInquiryResponse(buildInquiry({ customerNationality: null, customerDocumentType: null })).requiredDocuments).toEqual([]);
  });

  it('P-06: latestQuotationId apunta a la cotizacion mas reciente (el repositorio entrega quotations DESC: indice 0)', () => {
    const newer = buildQuotation({ id: 'quo-new', createdAt: new Date('2026-09-24T10:00:00Z') });
    const older = buildQuotation({ id: 'quo-old', createdAt: new Date('2026-09-23T10:00:00Z') });
    const response = toInquiryResponse(buildInquiry({ quotations: [newer, older] }));

    expect(response.latestQuotationId).toBe('quo-new');
    expect(response.quotations[0].id).toBe('quo-new');
    expect(toInquiryResponse(buildInquiry()).latestQuotationId).toBeNull();
  });
});
