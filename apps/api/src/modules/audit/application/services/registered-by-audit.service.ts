import { Injectable } from '@nestjs/common';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import {
  isSyntheticOrTechnicalActorName,
  ResolvedActor,
  UNKNOWN_ACTOR_LABEL,
  UserActorNameResolverService,
} from './user-actor-name-resolver.service';

export interface RegisteredByActor {
  id: string;
  correo: string | null;
  nombre: string;
}

export interface RegisteredByFields {
  registradoPor: RegisteredByActor | null;
  registradoEn: string | null;
}

/**
 * H-N21 (10-dic-2026) + Correo y nombre del responsable (11-dic-2026):
 * servicio compartido para exponer `registradoPor { id, correo, nombre }` y `registradoEn` (ISO UTC)
 * únicamente cuando el actor cuenta con el permiso explícito `AUDIT.VIEW_ACTORS` (Gerencia y Administrador de plataforma).
 * Al leer manda el id del actor: siempre resuelve contra Firebase + Employee cuando existe `createdBy`,
 * dejando el texto guardado solo como respaldo cuando no hay id o no se pudo resolver.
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

  async resolveActors(
    uids: ReadonlyArray<string | null | undefined>,
    companyId?: string,
  ): Promise<Map<string, ResolvedActor>> {
    const valid = uids.filter((u): u is string => Boolean(u && u.trim()));
    if (valid.length === 0) return new Map();
    return this.nameResolver.resolveActors(valid, companyId);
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
    createdByEmail?: string | null;
    createdAt?: Date | string | null;
    actorsMap?: ReadonlyMap<string, ResolvedActor>;
    namesMap?: ReadonlyMap<string, string>;
  }): RegisteredByFields {
    const uid = input.createdBy?.trim() || null;
    const at =
      input.createdAt instanceof Date
        ? input.createdAt.toISOString()
        : typeof input.createdAt === 'string'
          ? input.createdAt
          : null;

    if (!uid) {
      return {
        registradoPor: null,
        registradoEn: at,
      };
    }

    const resolvedFromActors = input.actorsMap?.get(uid);
    if (resolvedFromActors) {
      return {
        registradoPor: {
          id: uid,
          correo: resolvedFromActors.correo,
          nombre: resolvedFromActors.nombre,
        },
        registradoEn: at,
      };
    }

    const resolvedFromNames = input.namesMap?.get(uid)?.trim() || null;
    const validResolvedName =
      resolvedFromNames && !isSyntheticOrTechnicalActorName(resolvedFromNames, uid)
        ? resolvedFromNames
        : null;
    const validStoredName = !isSyntheticOrTechnicalActorName(input.createdByName, uid)
      ? input.createdByName?.trim() || null
      : null;

    const storedEmail = input.createdByEmail?.trim() || null;
    const inferredEmail =
      storedEmail ??
      (validResolvedName?.includes('@')
        ? validResolvedName
        : validStoredName?.includes('@')
          ? validStoredName
          : null);

    const nombre = validResolvedName ?? validStoredName ?? inferredEmail ?? UNKNOWN_ACTOR_LABEL;

    return {
      registradoPor: {
        id: uid,
        correo: inferredEmail,
        nombre,
      },
      registradoEn: at,
    };
  }
}
