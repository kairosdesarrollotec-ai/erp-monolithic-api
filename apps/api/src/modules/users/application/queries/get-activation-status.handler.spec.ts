import { ServiceUnavailableException } from '@nestjs/common';
import { GetActivationStatusHandler } from './get-activation-status.handler';
import { GetActivationStatusQuery } from './get-activation-status.query';
import { UserProfileRepositoryPort } from '../ports/user-profile-repository.port';
import { MfaEnrollmentStatusPort } from '../ports/mfa-enrollment-status.port';

function buildMfaStatus(hasTotp = true): jest.Mocked<MfaEnrollmentStatusPort> {
  return {
    hasTotpFactor: jest.fn().mockResolvedValue(hasTotp),
  };
}

describe('GetActivationStatusHandler', () => {
  it('requiere cambio de contrasena y MFA si el perfil recien fue creado', async () => {
    const repository: jest.Mocked<UserProfileRepositoryPort> = {
      findByFirebaseUid: jest.fn().mockResolvedValue({
        id: 'p1',
        organizationId: 'org-1',
        firebaseUid: 'uid-1',
        requiresPasswordChange: true,
        mfaEnrolledAt: null,
      }),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    const mfaStatus = buildMfaStatus(false);
    const handler = new GetActivationStatusHandler(repository, mfaStatus);

    const result = await handler.execute(new GetActivationStatusQuery('uid-1'));

    expect(result).toEqual({ requiresPasswordChange: true, requiresMfaEnrollment: true });
    expect(mfaStatus.hasTotpFactor).toHaveBeenCalledWith('uid-1');
  });

  it('no requiere nada si el perfil ya completo activacion y tiene factor TOTP en Firebase', async () => {
    const repository: jest.Mocked<UserProfileRepositoryPort> = {
      findByFirebaseUid: jest.fn().mockResolvedValue({
        id: 'p1',
        organizationId: 'org-1',
        firebaseUid: 'uid-1',
        requiresPasswordChange: false,
        mfaEnrolledAt: new Date('2026-01-01'),
      }),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    const mfaStatus = buildMfaStatus(true);
    const handler = new GetActivationStatusHandler(repository, mfaStatus);

    const result = await handler.execute(new GetActivationStatusQuery('uid-1'));

    expect(result).toEqual({ requiresPasswordChange: false, requiresMfaEnrollment: false });
  });

  it('usuario exento (sin UserProfile): no requiere activacion ni fuerza MFA ni consulta Firebase', async () => {
    const repository: jest.Mocked<UserProfileRepositoryPort> = {
      findByFirebaseUid: jest.fn().mockResolvedValue(null),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    const mfaStatus = buildMfaStatus(false);
    const handler = new GetActivationStatusHandler(repository, mfaStatus);

    const result = await handler.execute(new GetActivationStatusQuery('uid-sin-perfil'));

    expect(result).toEqual({ requiresPasswordChange: false, requiresMfaEnrollment: false });
    expect(mfaStatus.hasTotpFactor).not.toHaveBeenCalled();
  });

  it('SC-ADM-PROP-05: usuario con autenticador reiniciado (requiresPasswordChange: false, mfaEnrolledAt: null) requiere solo enrolar MFA sin cambiar contrasena', async () => {
    const repository: jest.Mocked<UserProfileRepositoryPort> = {
      findByFirebaseUid: jest.fn().mockResolvedValue({
        id: 'p-reset',
        organizationId: 'org-1',
        firebaseUid: 'uid-reset',
        requiresPasswordChange: false,
        mfaEnrolledAt: null,
      }),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    const handler = new GetActivationStatusHandler(repository, buildMfaStatus(false));

    const result = await handler.execute(new GetActivationStatusQuery('uid-reset'));

    expect(result).toEqual({ requiresPasswordChange: false, requiresMfaEnrollment: true });
  });

  it('hueco 2.2 (Firebase fuente de verdad): devuelve requiresMfaEnrollment: true si la cuenta no tiene factor TOTP en Firebase aunque mfa_enrolled_at tenga valor', async () => {
    const repository: jest.Mocked<UserProfileRepositoryPort> = {
      findByFirebaseUid: jest.fn().mockResolvedValue({
        id: 'p-intermedio',
        organizationId: 'org-1',
        firebaseUid: 'uid-intermedio',
        requiresPasswordChange: false,
        mfaEnrolledAt: new Date('2026-10-01T12:00:00Z'),
      }),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    const mfaStatus = buildMfaStatus(false);
    const handler = new GetActivationStatusHandler(repository, mfaStatus);

    const result = await handler.execute(new GetActivationStatusQuery('uid-intermedio'));

    expect(result).toEqual({ requiresPasswordChange: false, requiresMfaEnrollment: true });
    expect(mfaStatus.hasTotpFactor).toHaveBeenCalledWith('uid-intermedio');
  });

  it('fail-closed (503): si la consulta a Firebase falla, lanza ServiceUnavailableException (503) y nunca asume que no hace falta enrolar', async () => {
    const repository: jest.Mocked<UserProfileRepositoryPort> = {
      findByFirebaseUid: jest.fn().mockResolvedValue({
        id: 'p-1',
        organizationId: 'org-1',
        firebaseUid: 'uid-1',
        requiresPasswordChange: false,
        mfaEnrolledAt: new Date('2026-10-01T12:00:00Z'),
      }),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    const mfaStatus: jest.Mocked<MfaEnrollmentStatusPort> = {
      hasTotpFactor: jest.fn().mockRejectedValue(new Error('Firebase network timeout')),
    };
    const handler = new GetActivationStatusHandler(repository, mfaStatus);

    await expect(handler.execute(new GetActivationStatusQuery('uid-1'))).rejects.toThrow(ServiceUnavailableException);
  });
});
