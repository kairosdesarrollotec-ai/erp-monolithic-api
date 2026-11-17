import 'reflect-metadata';
import { ExecutionContext, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getAuth } from 'firebase-admin/auth';
import { IS_PUBLIC_KEY } from '../../../../common/decorators/public.decorator';
import { ALLOW_FIRST_FACTOR_ONLY_KEY } from '../../../../common/decorators/allow-first-factor-only.decorator';
import { UserProfileRepositoryPort } from '../../application/ports/user-profile-repository.port';
import { MfaRequiredError } from '../../domain/mfa-required.error';
import { UsersController } from '../../presentation/http/users.controller';
import { FirebaseAuthGuard, AuthenticatedRequest } from './firebase-auth.guard';

describe('FirebaseAuthGuard (P3 checkRevoked + H-SEC-01 MFA obligatorio en guard general)', () => {
  const verifyIdToken = jest.fn();
  const reflector = new Reflector();
  let userProfiles: jest.Mocked<UserProfileRepositoryPort>;
  let guard: FirebaseAuthGuard;
  let isPublic = false;
  let allowFirstFactorOnly = false;

  function context(headers: Record<string, string>, reqPatch: Partial<AuthenticatedRequest> = {}): ExecutionContext {
    const handler = () => undefined;
    const cls = class TestClass {};
    if (isPublic) {
      Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
    }
    if (allowFirstFactorOnly) {
      Reflect.defineMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, true, handler);
    }
    const request: AuthenticatedRequest = { headers, ...reqPatch } as unknown as AuthenticatedRequest;
    return {
      getHandler: () => handler,
      getClass: () => cls,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  const bearer = { authorization: 'Bearer valid-id-token' };

  beforeEach(() => {
    jest.clearAllMocks();
    isPublic = false;
    allowFirstFactorOnly = false;
    (getAuth as jest.Mock).mockReturnValue({ verifyIdToken });
    userProfiles = {
      findByFirebaseUid: jest.fn().mockResolvedValue({
        id: 'prof-1',
        organizationId: 'org-1',
        firebaseUid: 'uid-user-123',
        requiresPasswordChange: false,
        mfaEnrolledAt: new Date('2026-10-01T00:00:00Z'),
      }),
      createProfile: jest.fn(),
      completeActivation: jest.fn(),
    };
    guard = new FirebaseAuthGuard(reflector, userProfiles);
  });

  afterEach(() => jest.restoreAllMocks());

  it('permite el acceso si el endpoint o controlador es público (@Public)', async () => {
    isPublic = true;
    const ctx = context({});
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('lanza UnauthorizedException (401) si falta la cabecera Authorization', async () => {
    const ctx = context({});
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('lanza UnauthorizedException (401) si la cabecera Authorization no es Bearer', async () => {
    const ctx = context({ authorization: 'Basic dXNlcjpwYXNz' });
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('llama a verifyIdToken con checkRevoked = true, pasa sin consultar BD cuando trae sign_in_second_factor y propaga datos de usuario', async () => {
    verifyIdToken.mockResolvedValue({
      uid: 'uid-user-123',
      email: 'user@veloxrent.pe',
      name: 'Usuario Prueba',
      firebase: { sign_in_second_factor: 'totp' },
    });

    const req: Partial<AuthenticatedRequest> = {};
    const ctx = context(bearer, req);

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(verifyIdToken).toHaveBeenCalledWith('valid-id-token', true);
    expect(userProfiles.findByFirebaseUid).not.toHaveBeenCalled();

    const httpReq = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    expect(httpReq.firebaseUid).toBe('uid-user-123');
    expect(httpReq.email).toBe('user@veloxrent.pe');
    expect(httpReq.displayName).toBe('Usuario Prueba');
  });

  it('lanza UnauthorizedException (401) si el token fue revocado en el servidor', async () => {
    verifyIdToken.mockRejectedValue(new Error('auth/id-token-revoked'));
    const ctx = context(bearer);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verifyIdToken).toHaveBeenCalledWith('valid-id-token', true);
  });

  it('lanza UnauthorizedException (401) si el token expiró o es inválido', async () => {
    verifyIdToken.mockRejectedValue(new Error('auth/id-token-expired'));
    const ctx = context(bearer);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verifyIdToken).toHaveBeenCalledWith('valid-id-token', true);
  });

  it('H-SEC-01: rechaza con 403 MFA_REQUIRED si el token no trae sign_in_second_factor y el usuario tiene UserProfile', async () => {
    verifyIdToken.mockResolvedValue({
      uid: 'uid-user-123',
      email: 'user@veloxrent.pe',
      firebase: { sign_in_provider: 'password' },
    });

    const ctx = context(bearer);
    const err = await guard.canActivate(ctx).catch((e) => e);

    expect(err).toBeInstanceOf(MfaRequiredError);
    expect(err.httpStatus).toBe(403);
    expect(err.code).toBe('MFA_REQUIRED');
    expect(err.message).toBe('Se requiere autenticación de segundo factor (MFA) para acceder a este recurso.');
    expect(userProfiles.findByFirebaseUid).toHaveBeenCalledWith('uid-user-123');
  });

  it('H-SEC-01: permite token de primer factor (sin sign_in_second_factor) en endpoints exentos con @AllowFirstFactorOnly()', async () => {
    allowFirstFactorOnly = true;
    verifyIdToken.mockResolvedValue({
      uid: 'uid-user-123',
      email: 'user@veloxrent.pe',
      firebase: { sign_in_provider: 'password' },
    });

    const ctx = context(bearer);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(userProfiles.findByFirebaseUid).not.toHaveBeenCalled();
  });

  it('H-SEC-01: permite token sin sign_in_second_factor para cuentas exentas (sin fila en user_profiles) y cachea el resultado', async () => {
    userProfiles.findByFirebaseUid.mockResolvedValue(null);
    verifyIdToken.mockResolvedValue({
      uid: 'uid-legacy-seed',
      email: 'demo@veloxrent.pe',
      firebase: { sign_in_provider: 'password' },
    });

    await expect(guard.canActivate(context(bearer))).resolves.toBe(true);
    await expect(guard.canActivate(context(bearer))).resolves.toBe(true);
    expect(userProfiles.findByFirebaseUid).toHaveBeenCalledTimes(1);
  });

  it('H-SEC-01 (fail-closed): responde 503 ServiceUnavailableException si falla la consulta de UserProfile o no hay repositorio', async () => {
    userProfiles.findByFirebaseUid.mockRejectedValueOnce(new Error('DB connection error'));
    verifyIdToken.mockResolvedValue({
      uid: 'uid-user-123',
      email: 'user@veloxrent.pe',
    });

    await expect(guard.canActivate(context(bearer))).rejects.toBeInstanceOf(ServiceUnavailableException);

    const guardWithoutRepo = new FirebaseAuthGuard(reflector, undefined);
    await expect(guardWithoutRepo.canActivate(context(bearer))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('UsersController marca solo activationStatus y completeActivationEndpoint con @AllowFirstFactorOnly()', () => {
    const proto = UsersController.prototype;
    expect(Reflect.getMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, proto.activationStatus)).toBe(true);
    expect(Reflect.getMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, proto.completeActivationEndpoint)).toBe(true);
    expect(Reflect.getMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, proto.profile)).toBeUndefined();
    expect(Reflect.getMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, proto.assignments)).toBeUndefined();
    expect(Reflect.getMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, proto.workContext)).toBeUndefined();
    expect(Reflect.getMetadata(ALLOW_FIRST_FACTOR_ONLY_KEY, proto.dashboard)).toBeUndefined();
  });
});
