import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { EntityTimelineQueryDto } from './dto/entity-timeline-query.dto';
import { UserActivityQueryDto } from './dto/user-activity-query.dto';

describe('Audit Query DTOs Validation (Punto 3)', () => {
  describe('EntityTimelineQueryDto', () => {
    it('falla con limit > 200', async () => {
      const dto = plainToInstance(EntityTimelineQueryDto, { limit: 201 });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      const limitError = errors.find((e) => e.property === 'limit');
      expect(limitError).toBeDefined();
      expect(limitError?.constraints?.max).toBeDefined();
    });

    it('falla con offset negativo o > 10000', async () => {
      const dtoNeg = plainToInstance(EntityTimelineQueryDto, { offset: -1 });
      const errorsNeg = await validate(dtoNeg);
      expect(errorsNeg.find((e) => e.property === 'offset')).toBeDefined();

      const dtoMax = plainToInstance(EntityTimelineQueryDto, { offset: 10001 });
      const errorsMax = await validate(dtoMax);
      expect(errorsMax.find((e) => e.property === 'offset')).toBeDefined();
    });

    it('falla con companyId no UUID', async () => {
      const dto = plainToInstance(EntityTimelineQueryDto, { companyId: 'not-a-uuid' });
      const errors = await validate(dto);
      expect(errors.find((e) => e.property === 'companyId')).toBeDefined();
    });

    it('acepta valores válidos dentro de rango', async () => {
      const dto = plainToInstance(EntityTimelineQueryDto, {
        limit: 100,
        offset: 0,
        companyId: 'b1a2c3d4-e5f6-4a8b-9c0d-1e2f3a4b5c6d',
        branchId: 'c2b3a4d5-e6f7-4a9b-8c1d-2e3f4a5b6c7d',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });
  });

  describe('UserActivityQueryDto', () => {
    it('falla con limit > 200', async () => {
      const dto = plainToInstance(UserActivityQueryDto, { limit: 250 });
      const errors = await validate(dto);
      expect(errors.find((e) => e.property === 'limit')).toBeDefined();
    });

    it('falla con from inválido que no es ISO8601', async () => {
      const dto = plainToInstance(UserActivityQueryDto, { from: '2026-13-45' });
      const errors = await validate(dto);
      const fromError = errors.find((e) => e.property === 'from');
      expect(fromError).toBeDefined();
      expect(fromError?.constraints?.isIso8601).toBeDefined();
    });

    it('falla con to inválido que no es ISO8601', async () => {
      const dto = plainToInstance(UserActivityQueryDto, { to: 'invalid-date' });
      const errors = await validate(dto);
      const toError = errors.find((e) => e.property === 'to');
      expect(toError).toBeDefined();
      expect(toError?.constraints?.isIso8601).toBeDefined();
    });

    it('acepta userId como string libre (Firebase UID) y no exige UUID', async () => {
      const dto = plainToInstance(UserActivityQueryDto, {
        userId: 'firebase-uid-alfa-12345',
        from: '2026-11-01T00:00:00Z',
        to: '2026-11-30T23:59:59Z',
        limit: 50,
        offset: 0,
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });
  });
});
