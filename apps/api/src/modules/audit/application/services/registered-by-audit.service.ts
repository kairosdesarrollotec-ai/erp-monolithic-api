import { Injectable } from '@nestjs/common';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { UserActorNameResolverService } from './user-actor-name-resolver.service';

export interface RegisteredByActor {
  id: string;
  nombre: string;
}

export interface RegisteredByFields {
  registradoPor: RegisteredByActor | null;
  registradoEn: string | null;
}

/**
 * H-N21 (10-dic-2026): servicio compartido para exponer `registradoPor { id, nombre }` y `registradoEn` (ISO UTC)
 * únicamente cuando el actor cuenta con el permiso explícito `AUDIT.VIEW_ACTORS` (Gerencia y Administrador de plataforma).
 * Resuelve nombres en lote por empresa para evitar consultas N+1 en listados.
 */
@Injectable()
export class RegisteredByAuditService {
  constructor(
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly nameResolver: UserActorNameResolverService,
  ) {}

  async canViewActors(input: { firebaseUid: string; companyId: string; branchId: string }): Promise<boolean> {
    try {
      const ctx = await this.workContext.authorize(input);
      return await this.matrixAuth.isAllowed(ctx.organizationId, ctx.roleId, 'AUDIT', 'VIEW_ACTORS', {
        companyId: ctx.companyId,
        branchId: ctx.branchId,
      });
    } catch {
      return false;
    }
  }

  async resolveNames(
    uids: ReadonlyArray<string | null | undefined>,
    companyId: string,
  ): Promise<Map<string, string>> {
    const valid = uids.filter((u): u is string => Boolean(u && u.trim()));
    if (valid.length === 0) return new Map();
    return this.nameResolver.resolveNames(valid, companyId);
  }

  format(input: {
    createdBy?: string | null;
    createdByName?: string | null;
    createdAt?: Date | string | null;
    namesMap?: ReadonlyMap<string, string>;
  }): RegisteredByFields {
    const uid = input.createdBy?.trim() || null;
    const resolvedName =
      input.createdByName?.trim() || (uid ? input.namesMap?.get(uid) : null) || uid;
    const at =
      input.createdAt instanceof Date
        ? input.createdAt.toISOString()
        : typeof input.createdAt === 'string'
          ? input.createdAt
          : null;
    return {
      registradoPor: uid ? { id: uid, nombre: resolvedName ?? uid } : null,
      registradoEn: at,
    };
  }
}
