import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../common/persistence/prisma.service';

export interface UserSessionState {
  sessionId: string;
  startedAt: Date;
  lastActivityAt: Date;
  lastPersistedAt: Date;
  companyId: string;
  branchId: string;
  organizationId: string;
}

export interface TrackActivityInput {
  userId: string;
  organizationId: string;
  companyId: string;
  branchId: string;
  ipAddress?: string;
  userAgent?: string;
  now?: Date;
}

/**
 * Servicio de rastreo de actividad e inicio de sesión desde el servidor (Fase 2, punto 5.1).
 * - Detecta el primer request del día o tras 30 min de inactividad y crea un evento SESSION_STARTED.
 * - Registra la última actividad del usuario con throttle de escritura a BD de 5 minutos como máximo.
 */
@Injectable()
export class UserActivityTrackerService {
  private readonly logger = new Logger(UserActivityTrackerService.name);
  static readonly INACTIVITY_THRESHOLD_MS = 30 * 60 * 1000; // 30 minutos
  static readonly DB_WRITE_THROTTLE_MS = 5 * 60 * 1000; // 5 minutos

  private readonly activeSessions = new Map<string, UserSessionState>();

  constructor(private readonly prisma: PrismaService) {}

  /** Para pruebas o reinicios: limpia la caché en memoria. */
  clearCache(): void {
    this.activeSessions.clear();
  }

  /** Devuelve el estado en memoria para pruebas de verificación. */
  getSessionState(userId: string): UserSessionState | undefined {
    return this.activeSessions.get(userId);
  }

  async trackActivity(input: TrackActivityInput): Promise<{ sessionId: string; isNewSession: boolean }> {
    const now = input.now ?? new Date();
    let state = this.activeSessions.get(input.userId);

    // Si ya existe en caché, evaluar inactividad de 30 min
    if (state) {
      const inactiveMs = now.getTime() - state.lastActivityAt.getTime();
      if (inactiveMs <= UserActivityTrackerService.INACTIVITY_THRESHOLD_MS) {
        // Sesión activa vigente: actualizar en memoria
        state.lastActivityAt = now;

        // Evaluar límite de escritura en base de datos (5 minutos)
        const sinceLastPersisted = now.getTime() - state.lastPersistedAt.getTime();
        if (sinceLastPersisted >= UserActivityTrackerService.DB_WRITE_THROTTLE_MS) {
          try {
            await this.prisma.userSession.update({
              where: { id: state.sessionId },
              data: { lastActivityAt: now },
            });
            state.lastPersistedAt = now;
          } catch (err) {
            this.logger.warn(`No se pudo actualizar lastActivityAt para sesión ${state.sessionId}: ${err}`);
          }
        }
        return { sessionId: state.sessionId, isNewSession: false };
      }
    }

    // Si no está en memoria, verificar si existe una sesión reciente de hoy en la base de datos
    const startOfDay = new Date(now);
    startOfDay.setUTCHours(0, 0, 0, 0);

    const recentSession = await this.prisma.userSession.findFirst({
      where: {
        userId: input.userId,
        startedAt: { gte: startOfDay },
      },
      orderBy: { startedAt: 'desc' },
    });

    if (recentSession) {
      const inactiveMs = now.getTime() - recentSession.lastActivityAt.getTime();
      if (inactiveMs <= UserActivityTrackerService.INACTIVITY_THRESHOLD_MS) {
        // Reanudar la sesión existente
        state = {
          sessionId: recentSession.id,
          startedAt: recentSession.startedAt,
          lastActivityAt: now,
          lastPersistedAt: recentSession.lastActivityAt,
          companyId: recentSession.operatingCompanyId,
          branchId: recentSession.branchId,
          organizationId: recentSession.organizationId,
        };
        this.activeSessions.set(input.userId, state);

        const sinceLastPersisted = now.getTime() - state.lastPersistedAt.getTime();
        if (sinceLastPersisted >= UserActivityTrackerService.DB_WRITE_THROTTLE_MS) {
          try {
            await this.prisma.userSession.update({
              where: { id: state.sessionId },
              data: { lastActivityAt: now },
            });
            state.lastPersistedAt = now;
          } catch (err) {
            this.logger.warn(`No se pudo actualizar lastActivityAt al reanudar sesión: ${err}`);
          }
        }
        return { sessionId: state.sessionId, isNewSession: false };
      }
    }

    // Crear una nueva sesión en base de datos
    const session = await this.prisma.userSession.create({
      data: {
        organizationId: input.organizationId,
        operatingCompanyId: input.companyId,
        branchId: input.branchId,
        userId: input.userId,
        startedAt: now,
        lastActivityAt: now,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
      },
    });

    // Registrar evento de auditoría SESSION_STARTED
    await this.prisma.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.userId,
        entityType: 'user_session',
        entityId: session.id,
        action: 'SESSION_STARTED',
        changes: {
          operatingCompanyId: input.companyId,
          branchId: input.branchId,
          startedAt: now.toISOString(),
        },
      },
    });

    // Guardar en memoria
    this.activeSessions.set(input.userId, {
      sessionId: session.id,
      startedAt: now,
      lastActivityAt: now,
      lastPersistedAt: now,
      companyId: input.companyId,
      branchId: input.branchId,
      organizationId: input.organizationId,
    });

    return { sessionId: session.id, isNewSession: true };
  }

  /**
   * Extrae el contexto del request autenticado y registra la actividad en segundo plano sin interrumpir el request.
   */
  async trackRequest(req: any): Promise<void> {
    const userId = req.firebaseUid;
    if (!userId) return;

    try {
      let companyId = (req.headers?.['x-company-id'] as string) || req.query?.companyId || req.body?.companyId;
      let branchId = (req.headers?.['x-branch-id'] as string) || req.query?.branchId || req.body?.branchId;
      let organizationId = req.headers?.['x-organization-id'] as string;

      if (!companyId || !branchId || !organizationId) {
        const assignment = await this.prisma.userCompanyAssignment.findFirst({
          where: { firebaseUid: userId, active: true },
          select: { organizationId: true, companyId: true, branchId: true },
        });
        if (assignment) {
          organizationId = organizationId || assignment.organizationId;
          companyId = companyId || assignment.companyId;
          branchId = branchId || assignment.branchId;
        }
      }

      if (!organizationId || !companyId || !branchId) return;

      await this.trackActivity({
        userId,
        organizationId,
        companyId,
        branchId,
        ipAddress: req.ip || req.connection?.remoteAddress,
        userAgent: typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      });
    } catch (err) {
      this.logger.debug(`Error silencioso al registrar actividad de usuario: ${err}`);
    }
  }
}
