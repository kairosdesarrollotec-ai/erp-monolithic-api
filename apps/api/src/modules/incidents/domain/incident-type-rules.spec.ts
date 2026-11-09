import { assertDecisionOutcomeForType, assertManagementDecisionAllowed, assertSeverityAllowedForType, describeDecisionOutcome } from './incident-rules';

describe('DEC-ALQ-UNAUTH-DRIVER-003 - reglas por tipo', () => {
  it('UNAUTHORIZED_DRIVER solo admite GRAVE; el resto de tipos acepta cualquier severidad', () => {
    expect(() => assertSeverityAllowedForType('UNAUTHORIZED_DRIVER', 'GRAVE')).not.toThrow();
    expect(() => assertSeverityAllowedForType('UNAUTHORIZED_DRIVER', 'MODERADA')).toThrow();
    expect(() => assertSeverityAllowedForType('KEY_LOSS', 'LEVE')).not.toThrow();
  });

  it('la decision (resolver/cerrar/derivar) exige rol GERENCIA para UNAUTHORIZED_DRIVER; ACTION queda abierta; rol sin clave de sistema queda excluido', () => {
    const types = ['UNAUTHORIZED_DRIVER'] as const;
    const kinds = ['RESOLVED', 'CLOSED', 'REFERRED_LEGAL'] as const;
    for (const type of types) {
      for (const kind of kinds) {
        expect(() => assertManagementDecisionAllowed(type, kind, 'GERENCIA')).not.toThrow();
        expect(() => assertManagementDecisionAllowed(type, kind, 'FRONT_OFFICE')).toThrow();
        expect(() => assertManagementDecisionAllowed(type, kind, null)).toThrow();
      }
      expect(() => assertManagementDecisionAllowed(type, 'ACTION', 'FRONT_OFFICE')).not.toThrow();
    }
    expect(() => assertManagementDecisionAllowed('KEY_LOSS', 'CLOSED', 'FRONT_OFFICE')).not.toThrow();
    expect(() => assertManagementDecisionAllowed('TOWING', 'CLOSED', 'FRONT_OFFICE')).not.toThrow();
  });
});

describe('resultado estructurado de la decision de Gerencia', () => {
  const outcome = { retainGuarantee: true, terminateContract: false };

  it('es obligatorio solo para UNAUTHORIZED_DRIVER, y no aplica a los demas tipos (incluido TOWING)', () => {
    expect(() => assertDecisionOutcomeForType('UNAUTHORIZED_DRIVER', outcome)).not.toThrow();
    expect(() => assertDecisionOutcomeForType('UNAUTHORIZED_DRIVER', undefined)).toThrow();
    expect(() => assertDecisionOutcomeForType('TOWING', undefined)).not.toThrow();
    expect(() => assertDecisionOutcomeForType('TOWING', outcome)).toThrow();
    expect(() => assertDecisionOutcomeForType('KEY_LOSS', undefined)).not.toThrow();
    expect(() => assertDecisionOutcomeForType('KEY_LOSS', outcome)).toThrow();
  });

  it('describeDecisionOutcome cubre las cuatro combinaciones', () => {
    expect(describeDecisionOutcome({ retainGuarantee: false, terminateContract: false })).toBe(
      'Decision de Gerencia: no se retiene la garantia; se mantiene el contrato.',
    );
    expect(describeDecisionOutcome(outcome)).toBe('Decision de Gerencia: se retiene la garantia; se mantiene el contrato.');
    expect(describeDecisionOutcome({ retainGuarantee: false, terminateContract: true })).toBe(
      'Decision de Gerencia: no se retiene la garantia; se resuelve el contrato.',
    );
    expect(describeDecisionOutcome({ retainGuarantee: true, terminateContract: true })).toBe(
      'Decision de Gerencia: se retiene la garantia; se resuelve el contrato.',
    );
  });
});
