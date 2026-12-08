import { checkReservationDocumentContent } from './reservation-document-content';

describe('checkReservationDocumentContent (N13)', () => {
  it('VIDEO_360 acepta video y rechaza imágenes o PDF', () => {
    expect(checkReservationDocumentContent('VIDEO_360', 'video/mp4')).toEqual({ ok: true });
    expect(checkReservationDocumentContent('VIDEO_360', 'video/webm')).toEqual({ ok: true });
    expect(checkReservationDocumentContent('VIDEO_360', 'image/jpeg')).toEqual({ ok: false, expected: 'video' });
    expect(checkReservationDocumentContent('VIDEO_360', 'application/pdf')).toEqual({ ok: false, expected: 'video' });
  });

  it('los demás documentos aceptan imagen o PDF y rechazan video', () => {
    for (const type of ['ID_DOCUMENT', 'LICENSE', 'PROOF_OF_ADDRESS', 'SIGNED_ACCEPTANCE', 'PAYMENT_VOUCHER', 'RUC_SHEET', 'ADDENDUM']) {
      expect(checkReservationDocumentContent(type, 'image/jpeg')).toEqual({ ok: true });
      expect(checkReservationDocumentContent(type, 'application/pdf')).toEqual({ ok: true });
      expect(checkReservationDocumentContent(type, 'video/mp4')).toEqual({ ok: false, expected: 'image_or_pdf' });
    }
  });
});
