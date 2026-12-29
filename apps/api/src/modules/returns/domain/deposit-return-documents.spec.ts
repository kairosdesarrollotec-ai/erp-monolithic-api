import { hasDepositReturnVoucher, isDepositReturnVoucherRequired } from './deposit-return-documents';

describe('deposit-return-documents', () => {
  const original = process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
  afterEach(() => {
    if (original === undefined) delete process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
    else process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = original;
  });

  it('la regla de cierre está apagada por defecto', () => {
    delete process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED;
    expect(isDepositReturnVoucherRequired()).toBe(false);
  });

  it('se activa con true/1/si y se apaga con cualquier otro valor', () => {
    for (const v of ['true', '1', 'SI', ' yes ']) {
      process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = v;
      expect(isDepositReturnVoucherRequired()).toBe(true);
    }
    for (const v of ['false', '0', '', 'no']) {
      process.env.DEPOSIT_RETURN_VOUCHER_REQUIRED = v;
      expect(isDepositReturnVoucherRequired()).toBe(false);
    }
  });

  it('reconoce el voucher de devolución entre los documentos del alquiler', () => {
    expect(hasDepositReturnVoucher([{ documentType: 'PAYMENT_VOUCHER' }])).toBe(false);
    expect(hasDepositReturnVoucher([{ documentType: 'DEPOSIT_RETURN_ACT' }])).toBe(false);
    expect(hasDepositReturnVoucher([{ documentType: 'PAYMENT_VOUCHER' }, { documentType: 'DEPOSIT_RETURN_VOUCHER' }])).toBe(true);
  });
});
