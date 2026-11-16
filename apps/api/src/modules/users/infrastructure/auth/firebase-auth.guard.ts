import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { initFirebaseAdmin } from '../../../../config/firebase-admin.config';
import { IS_PUBLIC_KEY } from '../../../../common/decorators/public.decorator';
import { ALLOW_FIRST_FACTOR_ONLY_KEY } from '../../../../common/decorators/allow-first-factor-only.decorator';
import { UserProfileRepositoryPort } from '../../application/ports/user-profile-repository.port';
import { MfaRequiredError } from '../../domain/mfa-required.error';

export interface AuthenticatedRequest extends Request {
  firebaseUid?: string;
  email?: string;
  displayName?: string;
  _firebaseAuthGuardVerified?: boolean;
}

interface CachedProfileMfaRequirement {
  requiresMfa: boolean;
  expiresAt: number;
}

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  static readonly PROFILE_CACHE_TTL_MS = 60_000;
  private readonly profileCache = new Map<string, CachedProfileMfaRequirement>();

  constructor(
    private readonly reflector: Reflector,
    @Optional() private readonly userProfileRepository?: UserProfileRepositoryPort,
  ) {}

  clearProfileCache(): void {
    this.profileCache.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request._firebaseAuthGuardVerified) return true;

    const header = request.headers.authorization;

    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Falta el token de autenticacion.');
    }

    const idToken = header.slice('Bearer '.length);

    let decoded: Awaited<ReturnType<ReturnType<typeof getAuth>['verifyIdToken']>>;
    try {
      initFirebaseAdmin();
      decoded = await getAuth().verifyIdToken(idToken, true);
    } catch {
      throw new UnauthorizedException('Token de autenticacion invalido o expirado.');
    }

    request.firebaseUid = decoded.uid;
    request.email = decoded.email;
    request.displayName =
      (decoded.name as string | undefined) ??
      ((decoded as Record<string, unknown>).displayName as string | undefined);

    const allowFirstFactorOnly = this.reflector.getAllAndOverride<boolean>(
      ALLOW_FIRST_FACTOR_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!allowFirstFactorOnly) {
      const hasSecondFactor = !!decoded.firebase?.sign_in_second_factor;
      if (!hasSecondFactor) {
        const requiresMfa = await this.isMfaRequiredForUser(decoded.uid);
        if (requiresMfa) {
          throw new MfaRequiredError();
        }
      }
    }

    request._firebaseAuthGuardVerified = true;
    return true;
  }

  private async isMfaRequiredForUser(firebaseUid: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.profileCache.get(firebaseUid);
    if (cached && cached.expiresAt > now) {
      return cached.requiresMfa;
    }

    if (!this.userProfileRepository) {
      throw new ServiceUnavailableException({
        code: 'MFA_PROFILE_CHECK_UNAVAILABLE',
        detail:
          'No se pudo verificar el perfil de seguridad del usuario en este momento. Intenta de nuevo en unos minutos.',
      });
    }

    let profile: Awaited<ReturnType<UserProfileRepositoryPort['findByFirebaseUid']>>;
    try {
      profile = await this.userProfileRepository.findByFirebaseUid(firebaseUid);
    } catch {
      throw new ServiceUnavailableException({
        code: 'MFA_PROFILE_CHECK_UNAVAILABLE',
        detail:
          'No se pudo verificar el perfil de seguridad del usuario en este momento. Intenta de nuevo en unos minutos.',
      });
    }

    const requiresMfa = profile !== null;
    this.profileCache.set(firebaseUid, {
      requiresMfa,
      expiresAt: now + FirebaseAuthGuard.PROFILE_CACHE_TTL_MS,
    });
    return requiresMfa;
  }
}
