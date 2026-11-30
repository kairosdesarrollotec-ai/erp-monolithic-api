import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';

interface CachedName {
  name: string;
  expiresAt: number;
}

/**
 * Servicio transversal de resolución de nombres legibles de usuarios y colaboradores (Fase 2, punto 5).
 * Resuelve el nombre del usuario a partir del catálogo de colaboradores (Employee.fullName)
 * o identificador legible, con caché en memoria de 5 minutos para optimizar lecturas masivas.
 */
@Injectable()
export class UserActorNameResolverService {
  private readonly nameCache = new Map<string, CachedName>();

  constructor(private readonly prisma: PrismaService) {}

  async resolveName(userId: string | null | undefined, operatingCompanyId?: string): Promise<string | null> {
    if (!userId) return null;
    const now = Date.now();
    const cached = this.nameCache.get(userId);
    if (cached && cached.expiresAt > now) {
      return cached.name;
    }

    // 1. Buscar en Employee por empresa operativa si se indica
    let employee = await this.prisma.employee.findFirst({
      where: {
        firebaseUid: userId,
        ...(operatingCompanyId ? { operatingCompanyId } : {}),
      },
      select: { fullName: true, email: true },
    });

    // 2. Si no se encontró por empresa, buscar en cualquier empresa
    if (!employee) {
      employee = await this.prisma.employee.findFirst({
        where: { firebaseUid: userId },
        select: { fullName: true, email: true },
      });
    }

    const resolvedName = employee?.fullName?.trim() || employee?.email?.trim() || `Usuario ${userId.slice(0, 8)}`;

    this.nameCache.set(userId, { name: resolvedName, expiresAt: now + 5 * 60_000 });
    return resolvedName;
  }

  async resolveNames(userIds: (string | null | undefined)[], operatingCompanyId?: string): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const missing: string[] = [];
    const now = Date.now();

    for (const uid of userIds) {
      if (!uid) continue;
      const cached = this.nameCache.get(uid);
      if (cached && cached.expiresAt > now) {
        result.set(uid, cached.name);
      } else {
        missing.push(uid);
      }
    }

    if (missing.length > 0) {
      const uniqueMissing = Array.from(new Set(missing));
      const employees = await this.prisma.employee.findMany({
        where: {
          firebaseUid: { in: uniqueMissing },
          ...(operatingCompanyId ? { operatingCompanyId } : {}),
        },
        select: { firebaseUid: true, fullName: true, email: true },
      });

      for (const emp of employees) {
        if (emp.firebaseUid) {
          const name = emp.fullName.trim() || emp.email?.trim() || `Usuario ${emp.firebaseUid.slice(0, 8)}`;
          this.nameCache.set(emp.firebaseUid, { name, expiresAt: now + 5 * 60_000 });
          result.set(emp.firebaseUid, name);
        }
      }

      for (const uid of uniqueMissing) {
        if (!result.has(uid)) {
          const fallback = `Usuario ${uid.slice(0, 8)}`;
          this.nameCache.set(uid, { name: fallback, expiresAt: now + 5 * 60_000 });
          result.set(uid, fallback);
        }
      }
    }

    return result;
  }
}
