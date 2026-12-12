import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { IdentityLookupPort } from '../../../admin/application/ports/identity-lookup.port';

export const UNKNOWN_ACTOR_LABEL = 'Usuario no identificado';

export interface ResolvedActor {
  correo: string | null;
  nombre: string;
}

interface CachedActor extends ResolvedActor {
  expiresAt: number;
}

const CACHE_TTL_MS = 5 * 60_000;

/**
 * Detecta valores sintéticos antiguos («Usuario <8 chars>») o UIDs técnicos
 * que nunca deben devolverse como nombre legible al usuario.
 */
export function isSyntheticOrTechnicalActorName(
  value: string | null | undefined,
  uid?: string | null,
): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return true;
  if (uid && trimmed === uid.trim()) return true;
  if (/^Usuario\s+[A-Za-z0-9_-]{6,12}$/i.test(trimmed)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) return true;
  if (/^[A-Za-z0-9_-]{20,}$/.test(trimmed) && !trimmed.includes(' ') && !trimmed.includes('@')) {
    return true;
  }
  return false;
}

/**
 * Helper compartido para resolver `{ correo, nombre }` priorizando el `uid`
 * del actor sobre cualquier texto histórico guardado en la base de datos.
 */
export function resolveActorFields(input: {
  uid?: string | null;
  actorsMap?: ReadonlyMap<string, ResolvedActor>;
  fallbackName?: string | null;
  fallbackEmail?: string | null;
}): { correo: string | null; nombre: string | null } {
  const uid = input.uid?.trim() || null;
  if (uid) {
    const resolved = input.actorsMap?.get(uid);
    if (resolved && (resolved.correo !== null || resolved.nombre !== UNKNOWN_ACTOR_LABEL)) {
      return { correo: resolved.correo, nombre: resolved.nombre };
    }
    const cleanEmail = input.fallbackEmail?.trim() || null;
    const trimmedFallback = input.fallbackName?.trim() || null;
    const isSameAsUid = Boolean(trimmedFallback && trimmedFallback === uid);
    const fallbackLooksHuman =
      Boolean(trimmedFallback) &&
      !isSyntheticOrTechnicalActorName(trimmedFallback, isSameAsUid ? null : uid) &&
      (!isSameAsUid || trimmedFallback!.includes(' ') || trimmedFallback!.includes('@'));
    const cleanFallbackName = fallbackLooksHuman ? trimmedFallback : null;
    const emailFromFallback =
      cleanEmail ?? (cleanFallbackName && cleanFallbackName.includes('@') ? cleanFallbackName : null);
    return {
      correo: emailFromFallback,
      nombre: cleanFallbackName ?? emailFromFallback ?? UNKNOWN_ACTOR_LABEL,
    };
  }

  const cleanEmail = input.fallbackEmail?.trim() || null;
  const cleanName = isSyntheticOrTechnicalActorName(input.fallbackName, null)
    ? null
    : input.fallbackName?.trim() || null;
  return {
    correo: cleanEmail ?? (cleanName && cleanName.includes('@') ? cleanName : null),
    nombre: cleanName ?? cleanEmail ?? null,
  };
}

/**
 * Servicio transversal de resolución de actores (correo + nombre legible).
 * Regla de negocio (11-dic-2026):
 * - `correo`: correo de la cuenta en Firebase; si no se obtiene, `Employee.email`; si tampoco, `null`.
 * - `nombre`: `Employee.fullName` si existe ficha vinculada; si no, el mismo `correo`;
 *   si no hay ninguno, «Usuario no identificado». Nunca devuelve fragmentos de UID.
 * - Caché en memoria de 5 minutos; una consulta fallida contra Firebase NO se guarda en caché.
 */
@Injectable()
export class UserActorNameResolverService {
  private readonly logger = new Logger(UserActorNameResolverService.name);
  private readonly actorCache = new Map<string, CachedActor>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly identityLookup?: IdentityLookupPort,
  ) {}

  async resolveActor(
    userId: string | null | undefined,
    operatingCompanyId?: string,
  ): Promise<ResolvedActor | null> {
    const uid = userId?.trim();
    if (!uid) return null;
    const map = await this.resolveActors([uid], operatingCompanyId);
    return map.get(uid) ?? { correo: null, nombre: UNKNOWN_ACTOR_LABEL };
  }

  async resolveActors(
    userIds: ReadonlyArray<string | null | undefined>,
    operatingCompanyId?: string,
  ): Promise<Map<string, ResolvedActor>> {
    const result = new Map<string, ResolvedActor>();
    const missing: string[] = [];
    const now = Date.now();

    for (const rawUid of userIds) {
      const uid = rawUid?.trim();
      if (!uid) continue;
      const cached = this.actorCache.get(uid);
      if (cached && cached.expiresAt > now) {
        result.set(uid, { correo: cached.correo, nombre: cached.nombre });
      } else {
        missing.push(uid);
      }
    }

    if (missing.length === 0) {
      return result;
    }

    const uniqueMissing = Array.from(new Set(missing));

    // 1. Buscar fichas en Employee (primero en la empresa operativa, luego global como respaldo)
    const employeesByUid = new Map<string, { fullName: string | null; email: string | null }>();
    const companyEmployees = await this.prisma.employee.findMany({
      where: {
        firebaseUid: { in: uniqueMissing },
        ...(operatingCompanyId ? { operatingCompanyId } : {}),
      },
      select: { firebaseUid: true, fullName: true, email: true },
    });

    for (const emp of companyEmployees) {
      if (emp.firebaseUid) {
        employeesByUid.set(emp.firebaseUid, {
          fullName: emp.fullName?.trim() || null,
          email: emp.email?.trim() || null,
        });
      }
    }

    if (operatingCompanyId) {
      const stillWithoutEmployee = uniqueMissing.filter((uid) => !employeesByUid.has(uid));
      if (stillWithoutEmployee.length > 0) {
        const globalEmployees = await this.prisma.employee.findMany({
          where: { firebaseUid: { in: stillWithoutEmployee } },
          select: { firebaseUid: true, fullName: true, email: true },
        });
        for (const emp of globalEmployees) {
          if (emp.firebaseUid && !employeesByUid.has(emp.firebaseUid)) {
            employeesByUid.set(emp.firebaseUid, {
              fullName: emp.fullName?.trim() || null,
              email: emp.email?.trim() || null,
            });
          }
        }
      }
    }

    // 2. Consultar Firebase en lote (si está disponible) sin cachear si falla
    let firebaseUsers: Record<string, { email: string | null; name: string | null }> = {};
    let firebaseFailed = false;
    if (this.identityLookup) {
      try {
        firebaseUsers = await this.identityLookup.findUsersByUids(uniqueMissing);
      } catch (err: unknown) {
        firebaseFailed = true;
        this.logger.warn(
          `No se pudo consultar Firebase Auth para ${uniqueMissing.length} uid(s); se usa respaldo sin cachear: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    for (const uid of uniqueMissing) {
      const emp = employeesByUid.get(uid);
      const fbEmail = firebaseUsers[uid]?.email?.trim() || null;
      const empEmail = emp?.email?.trim() || null;
      const empFullName = emp?.fullName?.trim() || null;

      const correo = fbEmail ?? empEmail ?? null;
      const nombre = empFullName ?? correo ?? UNKNOWN_ACTOR_LABEL;
      const resolved: ResolvedActor = { correo, nombre };

      result.set(uid, resolved);
      if (!firebaseFailed) {
        this.actorCache.set(uid, { ...resolved, expiresAt: now + CACHE_TTL_MS });
      }
    }

    return result;
  }

  async resolveName(
    userId: string | null | undefined,
    operatingCompanyId?: string,
  ): Promise<string | null> {
    const resolved = await this.resolveActor(userId, operatingCompanyId);
    return resolved?.nombre ?? null;
  }

  async resolveNames(
    userIds: ReadonlyArray<string | null | undefined>,
    operatingCompanyId?: string,
  ): Promise<Map<string, string>> {
    const actors = await this.resolveActors(userIds, operatingCompanyId);
    const result = new Map<string, string>();
    for (const [uid, actor] of actors.entries()) {
      result.set(uid, actor.nombre);
    }
    return result;
  }
}
