/**
 * O-35 / A2: Saneamiento histórico de URLs firmadas en base de datos.
 *
 * Limpia cualquier query string firmado (X-Goog-Signature, token=) en:
 * - `vehicles.photoUrl`
 * - `audit_events.changes`
 *
 * MODO DE USO:
 *   1. Simulación (dry-run por defecto - seguro para producción, NO escribe en BD):
 *      npx ts-node scripts/sanitize-signed-urls-history.ts
 *
 *   2. Aplicación controlada (requiere flag explícito --apply):
 *      npx ts-node scripts/sanitize-signed-urls-history.ts --apply
 *      (Genera automáticamente un archivo de respaldo .backup-signed-urls-<timestamp>.json antes de escribir).
 *
 *   3. Reversión desde respaldo (en caso de requerir rollback):
 *      npx ts-node scripts/sanitize-signed-urls-history.ts --rollback .backup-signed-urls-<timestamp>.json
 *
 * CONVIVENCIA CON LA AUDITORÍA DE SOLO ANEXAR:
 *   En marcos de cumplimiento normativo (SOC2, ISO 27001, GDPR y directivas de privacidad de datos),
 *   la redacción de tokens de acceso y firmas de URLs temporales (`X-Goog-Signature`, query strings firmados)
 *   constituye una remediación de seguridad técnica (sanitization of sensitive credentials leakage).
 *   La integridad del evento de auditoría se mantiene intacta: el actor, timestamp, tipo de entidad, ID,
 *   tipo de acción y la ruta canónica al objeto (ej. `vehicle-photos/<empresa>/<id>.jpg`) permanecen sin
 *   alteración. Solo se retiran los parámetros de consulta que concedían autorización temporal de lectura
 *   sin pasar por la capa de autorización de la aplicación.
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { sanitizeAuditValue } from '../src/modules/audit/infrastructure/persistence/prisma-audit-event.repository';
import { sanitizeStorageUrl } from '../src/modules/fleet/domain/vehicle';

interface BackupData {
  createdAt: string;
  vehicles: Array<{ id: string; plate: string; photoUrl: string | null }>;
  auditEvents: Array<{ id: string; changes: unknown }>;
}

async function rollback(prisma: PrismaClient, backupFilePath: string): Promise<void> {
  const resolved = path.resolve(process.cwd(), backupFilePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Archivo de respaldo no encontrado en: ${resolved}`);
  }
  console.log(`[O-35 Rollback] Leyendo respaldo desde: ${resolved}`);
  const raw = fs.readFileSync(resolved, 'utf-8');
  const data: BackupData = JSON.parse(raw);

  console.log(`[O-35 Rollback] Restaurando ${data.vehicles.length} vehículos y ${data.auditEvents.length} eventos de auditoría...`);

  for (const v of data.vehicles) {
    await prisma.vehicle.update({
      where: { id: v.id },
      data: { photoUrl: v.photoUrl },
    });
  }

  for (const ev of data.auditEvents) {
    await prisma.auditEvent.update({
      where: { id: ev.id },
      data: { changes: ev.changes as any },
    });
  }

  console.log('[O-35 Rollback] Reversión completada exitosamente.');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const rollbackIdx = args.indexOf('--rollback');
  const isApply = args.includes('--apply');
  const prisma = new PrismaClient();

  try {
    if (rollbackIdx !== -1) {
      const backupFile = args[rollbackIdx + 1];
      if (!backupFile) {
        console.error('Error: Debe especificar la ruta al archivo de respaldo después de --rollback');
        process.exit(1);
      }
      await rollback(prisma, backupFile);
      return;
    }

    console.log(`[O-35 Sanitizer] Modo de ejecución: ${isApply ? 'APLICAR CAMBIOS (--apply)' : 'SIMULACIÓN (dry-run por defecto)'}`);
    if (!isApply) {
      console.log('[O-35 Sanitizer] NOTA: No se escribirá nada en la base de datos. Para aplicar, usa el flag --apply');
    }

    // 1. Detección de vehículos con query parameters en photoUrl
    const vehiclesWithQuery = await prisma.vehicle.findMany({
      where: {
        photoUrl: {
          contains: '?',
        },
      },
      select: { id: true, plate: true, photoUrl: true },
    });

    console.log(`[O-35 Sanitizer] Vehículos encontrados con query en photoUrl: ${vehiclesWithQuery.length}`);

    const vehicleCandidates: Array<{ id: string; plate: string; photoUrl: string | null; cleanUrl: string | null }> = [];
    for (const v of vehiclesWithQuery) {
      const cleanUrl = sanitizeStorageUrl(v.photoUrl);
      if (cleanUrl !== v.photoUrl) {
        vehicleCandidates.push({ id: v.id, plate: v.plate, photoUrl: v.photoUrl, cleanUrl });
        console.log(`  Vehículo ${v.plate} (${v.id}):\n    Original: ${v.photoUrl}\n    Saneado:  ${cleanUrl}`);
      }
    }

    // 2. Detección de audit_events con URLs firmadas en changes
    const auditEvents = await prisma.auditEvent.findMany({
      where: {
        OR: [
          { changes: { path: ['photoUrl'], string_contains: '?' } },
          { changes: { path: ['photoUrl', 'to'], string_contains: '?' } },
        ],
      },
      take: 1000,
    });

    console.log(`[O-35 Sanitizer] Audit events candidatos analizados: ${auditEvents.length}`);

    const auditCandidates: Array<{ id: string; originalChanges: unknown; sanitizedChanges: unknown }> = [];
    for (const ev of auditEvents) {
      const originalStr = JSON.stringify(ev.changes);
      const sanitized = sanitizeAuditValue(ev.changes);
      const sanitizedStr = JSON.stringify(sanitized);

      if (originalStr !== sanitizedStr) {
        auditCandidates.push({ id: ev.id, originalChanges: ev.changes, sanitizedChanges: sanitized });
      }
    }

    console.log(
      `[O-35 Sanitizer] Diagnóstico: ${vehicleCandidates.length} vehículos y ${auditCandidates.length} eventos de auditoría requieren saneamiento.`,
    );

    if (isApply) {
      if (vehicleCandidates.length === 0 && auditCandidates.length === 0) {
        console.log('[O-35 Sanitizer] No hay registros que requieran saneamiento. Finalizando.');
        return;
      }

      // Generar respaldo en archivo JSON antes de cualquier escritura
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.resolve(process.cwd(), `.backup-signed-urls-${timestamp}.json`);
      const backupPayload: BackupData = {
        createdAt: new Date().toISOString(),
        vehicles: vehicleCandidates.map((c) => ({ id: c.id, plate: c.plate, photoUrl: c.photoUrl })),
        auditEvents: auditCandidates.map((c) => ({ id: c.id, changes: c.originalChanges })),
      };
      fs.writeFileSync(backupPath, JSON.stringify(backupPayload, null, 2), 'utf-8');
      console.log(`[O-35 Sanitizer] Respaldo previo guardado en: ${backupPath}`);

      // Aplicar modificaciones en base de datos
      for (const vc of vehicleCandidates) {
        await prisma.vehicle.update({
          where: { id: vc.id },
          data: { photoUrl: vc.cleanUrl },
        });
      }

      for (const ac of auditCandidates) {
        await prisma.auditEvent.update({
          where: { id: ac.id },
          data: { changes: ac.sanitizedChanges as any },
        });
      }

      console.log(
        `[O-35 Sanitizer] Éxito: Se modificaron ${vehicleCandidates.length} filas en 'vehicles' y ${auditCandidates.length} filas en 'audit_events'.`,
      );
    } else {
      console.log('[O-35 Sanitizer] Fin de simulación (dry-run). Ningún dato fue alterado.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[O-35 Sanitizer] Error fatal durante la ejecución:', err);
  process.exit(1);
});
