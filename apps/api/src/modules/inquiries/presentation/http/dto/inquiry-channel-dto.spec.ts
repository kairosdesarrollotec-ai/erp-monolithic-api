import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { INQUIRY_CHANNELS, QUICK_INQUIRY_CHANNELS } from '../../../domain/inquiry-channel';
import { CreateQuickInquiryDto } from './create-quick-inquiry.dto';
import { ListInquiriesQueryDto } from './list-inquiries-query.dto';
import { UpdateInquiryDto } from './update-inquiry.dto';

const UUID = '3e18e07a-e186-4f9d-9a58-388f34256811';

function errorsFor<T extends object>(cls: new () => T, plain: object): string[] {
  const errors = validateSync(plainToInstance(cls, plain) as object);
  return errors.map((e) => e.property);
}

describe('Canales de contacto de la consulta (14-dic-2026)', () => {
  it('incluye Oficina, TikTok, Instagram y Facebook y conserva los anteriores', () => {
    for (const c of ['WHATSAPP', 'LLAMADA', 'PRESENCIAL', 'WEB', 'REDES', 'OFICINA', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK']) {
      expect(INQUIRY_CHANNELS).toContain(c);
    }
  });

  it.each([...QUICK_INQUIRY_CHANNELS])('el registro rápido acepta %s', (channel) => {
    const errors = errorsFor(CreateQuickInquiryDto, {
      companyId: UUID,
      branchId: UUID,
      channel,
      contactPhone: '999888777',
      inquiryDetails: 'Detalle',
    });
    expect(errors).not.toContain('channel');
  });

  it.each(['OFICINA', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK'])('editar la consulta acepta %s', (channel) => {
    expect(errorsFor(UpdateInquiryDto, { companyId: UUID, branchId: UUID, channel })).not.toContain('channel');
  });

  it.each(['OFICINA', 'TIKTOK', 'INSTAGRAM', 'FACEBOOK'])('el filtro de la lista acepta %s', (channel) => {
    expect(errorsFor(ListInquiriesQueryDto, { companyId: UUID, branchId: UUID, channel })).not.toContain('channel');
  });

  it('rechaza un canal inventado', () => {
    expect(errorsFor(UpdateInquiryDto, { companyId: UUID, branchId: UUID, channel: 'CORREO' })).toContain('channel');
    expect(
      errorsFor(CreateQuickInquiryDto, {
        companyId: UUID, branchId: UUID, channel: 'CORREO', contactPhone: '999888777', inquiryDetails: 'x',
      }),
    ).toContain('channel');
  });
});
