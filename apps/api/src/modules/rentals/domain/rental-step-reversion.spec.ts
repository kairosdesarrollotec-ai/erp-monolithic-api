import {
  assertStepStatusAllowed,
  evaluateStepReversionCriticalChanges,
  assertReopenContractingAllowed,
  STEP1_ALLOWED_STATUSES,
  STEP2_ALLOWED_STATUSES,
  STEP3_ALLOWED_STATUSES,
} from './rental-step-reversion';
import { RentalAlreadyActiveError, RentalStateConflictError } from './rental-errors';
import { BadRequestException } from '@nestjs/common';

describe('rental-step-reversion (T9 - Dominio y Reapertura)', () => {
  describe('assertStepStatusAllowed', () => {
    it('permite re-guardar paso 1 en estados pre-formalizacion (DRAFT, VALIDATION, NOTARY_EVALUATION, CONTRACTING)', () => {
      for (const status of STEP1_ALLOWED_STATUSES) {
        expect(() => assertStepStatusAllowed(status, STEP1_ALLOWED_STATUSES, 'validar documentos en')).not.toThrow();
      }
    });

    it('permite re-guardar paso 2 en VALIDATION, NOTARY_EVALUATION, CONTRACTING', () => {
      for (const status of STEP2_ALLOWED_STATUSES) {
        expect(() => assertStepStatusAllowed(status, STEP2_ALLOWED_STATUSES, 'registrar alcolimetro en')).not.toThrow();
      }
    });

    it('permite re-guardar paso 3 en NOTARY_EVALUATION, CONTRACTING', () => {
      for (const status of STEP3_ALLOWED_STATUSES) {
        expect(() => assertStepStatusAllowed(status, STEP3_ALLOWED_STATUSES, 'evaluar notaria en')).not.toThrow();
      }
    });

    it('rechaza re-guardar en PENDING_DELIVERY (exige comando de reapertura)', () => {
      expect(() => assertStepStatusAllowed('PENDING_DELIVERY', STEP1_ALLOWED_STATUSES, 'validar paso 1 en')).toThrow(
        RentalStateConflictError,
      );
      expect(() => assertStepStatusAllowed('PENDING_DELIVERY', STEP2_ALLOWED_STATUSES, 'validar paso 2 en')).toThrow(
        RentalStateConflictError,
      );
      expect(() => assertStepStatusAllowed('PENDING_DELIVERY', STEP3_ALLOWED_STATUSES, 'validar paso 3 en')).toThrow(
        RentalStateConflictError,
      );
    });

    it('bloquea estrictamente cualquier re-guardado en ACTIVE con 422 RENTAL_ALREADY_ACTIVE', () => {
      expect(() => assertStepStatusAllowed('ACTIVE', STEP1_ALLOWED_STATUSES, 'validar paso 1 en')).toThrow(
        RentalAlreadyActiveError,
      );
      expect(() => assertStepStatusAllowed('ACTIVE', STEP2_ALLOWED_STATUSES, 'validar paso 2 en')).toThrow(
        RentalAlreadyActiveError,
      );
      expect(() => assertStepStatusAllowed('ACTIVE', STEP3_ALLOWED_STATUSES, 'validar paso 3 en')).toThrow(
        RentalAlreadyActiveError,
      );
    });
  });

  describe('evaluateStepReversionCriticalChanges', () => {
    it('cambio de conductor (paso 1): marca revalidacion en validacion, notaria y contrato', () => {
      const flags = evaluateStepReversionCriticalChanges({
        currentParties: [{ customerId: 'cust-1', role: 'DRIVER' }],
        newPartyCustomerId: 'cust-2',
      });

      expect(flags).toEqual({
        validationRequiresRecheck: true,
        notaryRequiresRecheck: true,
        contractRequiresRecheck: true,
      });
    });

    it('cambio de resultado de alcoholimetro (paso 2): marca revalidacion en notaria y contrato', () => {
      const flags = evaluateStepReversionCriticalChanges({
        previousAlcoholResult: 'FAVORABLE',
        newAlcoholResult: 'DESFAVORABLE',
      });

      expect(flags).toEqual({
        validationRequiresRecheck: false,
        notaryRequiresRecheck: true,
        contractRequiresRecheck: true,
      });
    });

    it('cambio en verificacion RENIEC o notaria (paso 3): marca revalidacion en contrato', () => {
      const flags = evaluateStepReversionCriticalChanges({
        previousReniecVerified: false,
        newReniecVerified: true,
      });

      expect(flags).toEqual({
        validationRequiresRecheck: false,
        notaryRequiresRecheck: false,
        contractRequiresRecheck: true,
      });
    });

    it('sin cambios criticos: mantiene las banderas previas intactas', () => {
      const flags = evaluateStepReversionCriticalChanges(
        {
          previousAlcoholResult: 'FAVORABLE',
          newAlcoholResult: 'FAVORABLE',
        },
        { validationRequiresRecheck: false, notaryRequiresRecheck: false, contractRequiresRecheck: false },
      );

      expect(flags).toEqual({
        validationRequiresRecheck: false,
        notaryRequiresRecheck: false,
        contractRequiresRecheck: false,
      });
    });
  });

  describe('assertReopenContractingAllowed', () => {
    it('permite reapertura en PENDING_DELIVERY con motivo valido >= 5 caracteres', () => {
      expect(() => assertReopenContractingAllowed('PENDING_DELIVERY', 'Cambio de titular solicitado por cliente')).not.toThrow();
    });

    it('rechaza reapertura sin motivo o con menos de 5 caracteres con 400 REASON_REQUIRED', () => {
      expect(() => assertReopenContractingAllowed('PENDING_DELIVERY', '')).toThrow(BadRequestException);
      expect(() => assertReopenContractingAllowed('PENDING_DELIVERY', 'abc')).toThrow(BadRequestException);
    });

    it('bloquea reapertura en ACTIVE con 422 RENTAL_ALREADY_ACTIVE', () => {
      expect(() => assertReopenContractingAllowed('ACTIVE', 'Motivo valido largo')).toThrow(RentalAlreadyActiveError);
      expect(() => assertReopenContractingAllowed('RETURNED', 'Motivo valido largo')).toThrow(RentalAlreadyActiveError);
    });

    it('rechaza reapertura en estados previos como VALIDATION o CONTRACTING con RentalStateConflictError', () => {
      expect(() => assertReopenContractingAllowed('VALIDATION', 'Motivo valido largo')).toThrow(RentalStateConflictError);
      expect(() => assertReopenContractingAllowed('CONTRACTING', 'Motivo valido largo')).toThrow(RentalStateConflictError);
    });
  });
});
