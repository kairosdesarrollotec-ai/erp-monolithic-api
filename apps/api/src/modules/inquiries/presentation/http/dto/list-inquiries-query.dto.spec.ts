import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListInquiriesQueryDto } from './list-inquiries-query.dto';

const BASE = {
  companyId: '11111111-1111-4111-8111-111111111111',
  branchId: '22222222-2222-4222-8222-222222222222',
};

async function errorsFor(extra: Record<string, unknown>) {
  const dto = plainToInstance(ListInquiriesQueryDto, { ...BASE, ...extra });
  return validate(dto, { whitelist: true, forbidNonWhitelisted: true });
}

describe('ListInquiriesQueryDto - status filter', () => {
  it.each([
    'SOLO_PRECIO',
    'REGISTRADA',
    'COTIZADA',
    'CONVERTIDA',
    'CERRADA_SIN_CONVERSION',
    'CANCELADA',
  ])('acepta status=%s', async (status) => {
    const errors = await errorsFor({ status });
    expect(errors).toHaveLength(0);
  });

  it('rechaza un status inválido', async () => {
    const errors = await errorsFor({ status: 'ESTADO_INVENTADO' });
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('status');
  });
});
