import {
  evaluateNotaryMatrix,
  NOTARY_POLICY_VERSION,
  PROHIBITED_NOTARY_EXEMPTION_MODELS,
} from './notary-matrix-policy';

describe('evaluateNotaryMatrix', () => {
  it('vehiculos prohibidos por alta siniestralidad (BR-ALQ-003) siempre devuelven MANDATORY sin excepcion', () => {
    for (const model of PROHIBITED_NOTARY_EXEMPTION_MODELS) {
      const output = evaluateNotaryMatrix({
        vehicleModel: `Toyota ${model} 4x4`,
        previousRentalsCount: 5,
        biometricVerified: true,
        thirdPathEligible: true,
      });

      expect(output.result).toBe('MANDATORY');
      expect(output.requiresApproval).toBe(false);
      expect(output.policyVersion).toBe(NOTARY_POLICY_VERSION);
      expect(output.reason).toContain('alto riesgo');
    }
  });

  it('cliente antiguo (> 2) + biometrico verificado + vehiculo de menor costo => THIRD_PATH_ELIGIBLE con aprobacion de Gerencia (BR-ALQ-004)', () => {
    const output = evaluateNotaryMatrix({
      vehicleModel: 'Nissan Versa',
      previousRentalsCount: 3,
      biometricVerified: true,
      thirdPathEligible: true,
      scoreRiskLevel: 'LOW',
    });

    expect(output.result).toBe('THIRD_PATH_ELIGIBLE');
    expect(output.requiresApproval).toBe(true);
    expect(output.approverRole).toBe('GERENCIA');
    expect(output.requiresResponsibilityDocument).toBe(true);
  });

  it('cliente antiguo + biometrico verificado pero vehiculo NO de menor costo => NOTARY_STANDARD dentro de horario y DOUBLE_DEPOSIT fuera de horario (Bloque F)', () => {
    const withinHours = evaluateNotaryMatrix({
      vehicleModel: 'Nissan Versa',
      previousRentalsCount: 3,
      biometricVerified: true,
      thirdPathEligible: false,
      notaryOpen: true,
    });
    expect(withinHours.result).toBe('NOTARY_STANDARD');
    expect(withinHours.requiresApproval).toBe(false);

    const outsideHours = evaluateNotaryMatrix({
      vehicleModel: 'Nissan Versa',
      previousRentalsCount: 3,
      biometricVerified: true,
      thirdPathEligible: false,
      notaryOpen: false,
    });
    expect(outsideHours.result).toBe('DOUBLE_DEPOSIT');
    expect(outsideHours.requiresApproval).toBe(true);
  });

  it('cliente recurrente con riesgo ALTO no accede a tercer camino y requiere notaria MANDATORY', () => {
    const output = evaluateNotaryMatrix({
      vehicleModel: 'Kia Rio',
      previousRentalsCount: 4,
      biometricVerified: true,
      thirdPathEligible: true,
      scoreRiskLevel: 'HIGH',
    });

    expect(output.result).toBe('MANDATORY');
    expect(output.requiresApproval).toBe(false);
  });

  it('cliente nuevo (<= 2 alquileres) dentro de horario => NOTARY_STANDARD (ya no DOUBLE_DEPOSIT); fuera de horario => DOUBLE_DEPOSIT con Gerencia', () => {
    const withinHours = evaluateNotaryMatrix({
      vehicleModel: 'Hyundai Accent',
      previousRentalsCount: 2,
      biometricVerified: true,
      thirdPathEligible: true,
      notaryOpen: true,
    });
    expect(withinHours.result).toBe('NOTARY_STANDARD');
    expect(withinHours.requiresApproval).toBe(false);

    const outsideHours = evaluateNotaryMatrix({
      vehicleModel: 'Hyundai Accent',
      previousRentalsCount: 2,
      biometricVerified: true,
      thirdPathEligible: true,
      notaryOpen: false,
    });
    expect(outsideHours.result).toBe('DOUBLE_DEPOSIT');
    expect(outsideHours.requiresApproval).toBe(true);
  });

  it('cliente antiguo sin biometrico verificado => MANUAL_REVIEW (revision manual de Gerencia)', () => {
    const output = evaluateNotaryMatrix({
      vehicleModel: 'Suzuki Swift',
      previousRentalsCount: 5,
      biometricVerified: false,
      thirdPathEligible: true,
    });

    expect(output.result).toBe('MANUAL_REVIEW');
    expect(output.requiresApproval).toBe(true);
    expect(output.approverRole).toBe('GERENCIA');
  });
});
