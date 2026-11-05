/**
 * O-35 / A2: Saneamiento historico de URLs firmadas en base de datos.
 *
 * Limpia cualquier query string firmado (X-Goog-Signature, token=) en:
 * - `vehicles.photoUrl`
 * - `audit_events.changes`
 *
 * USO:
 *   npx ts-node scripts/sanitize-signed-urls-history.ts            # Modo simulacion (dry-run)
 *   npx ts-node scripts/sanitize-signed-urls-history.ts --apply    # Aplica cambios reales
 */
import { PrismaClient } from '@prisma/client';
import { sanitizeAuditValue } from '../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { sanitizeStorageUrl } from '../src/modules/fleet/domain/vehicle';

async function main(): Promise<void> {
  const isApply = process.argv.includes('--apply');
  console.log(`[O-35 Sanitizer] Iniciando en modo: ${isApply ? 'APLICAR CAMBIOS (--apply)' : 'SIMULACIÓN (dry-run)'}`);

  const prisma = new PrismaClient();
  try {
    // 1. Saneamiento de vehículos con query parameters en photoUrl
    const vehiclesWithQuery = await prisma.vehicle.findMany({
      where: {
        photoUrl: {
          contains: '?',
        },
      },
      select: { id: true, plate: true, photoUrl: true },
    });

    console.log(`[O-35 Sanitizer] Vehículos encontrados con query en photoUrl: ${vehiclesWithQuery.length}`);

    let vehiclesUpdated = 0;
    for (const v of vehiclesWithQuery) {
      const cleanUrl = sanitizeStorageUrl(v.photoUrl);
      if (cleanUrl !== v.photoUrl) {
        vehiclesUpdated++;
        console.log(`  Vehículo ${v.plate} (${v.id}):\n    Antes: ${v.photoUrl}\n    Limpio: ${cleanUrl}`);
        if (isApply) {
          await prisma.vehicle.update({
            where: { id: v.id },
            data: { photoUrl: cleanUrl },
          });
        }
      }
    }

    // 2. Saneamiento de audit_events con X-Goog-Signature o token= en changes
    const auditEvents = await prisma.auditEvent.findMany({
      where: {
        OR: [
          { changes: { path: ['photoUrl'], string_contains: '?' } },
          { changes: { path: ['photoUrl', 'to'], string_contains: '?' } },
        ],
      },
      take: 500,
    });

    console.log(`[O-35 Sanitizer] Audit events candidatos a revisar: ${auditEvents.length}`);

    let auditEventsUpdated = 0;
    for (const ev of auditEvents) {
      const originalStr = JSON.stringify(ev.changes);
      const sanitized = sanitizeAuditValue(ev.changes);
      const sanitizedStr = JSON.stringify(sanitized);

      if (originalStr !== sanitizedStr) {
        auditEventsUpdated++;
        if (isApply) {
          await prisma.auditEvent.update({
            where: { id: ev.id },
            data: { changes: sanitized as any },
          });
        }
      }
    }

    console.log(
      `[O-35 Sanitizer] Resumen: ${vehiclesUpdated} vehículos y ${auditEventsUpdated} eventos de auditoría ${
        isApply ? 'actualizados exitosamente' : 'requieren saneamiento (ejecuta con --apply para guardar)'
      }.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[O-35 Sanitizer] Error durante la ejecucion:', err);
  process.exit(1);
});
