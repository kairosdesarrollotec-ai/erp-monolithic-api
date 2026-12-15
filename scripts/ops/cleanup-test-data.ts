#!/usr/bin/env ts-node
/**
 * Bloque D (15-dic-2026): Script operativo de limpieza de datos de prueba (develop / main).
 *
 * Uso:
 *   # Descubrir candidatos PRUEBA/QA en develop (solo dry-run):
 *   npx ts-node scripts/ops/cleanup-test-data.ts --env develop --discover
 *
 *   # Dry-run con lista explícita de IDs:
 *   npx ts-node scripts/ops/cleanup-test-data.ts --env main --ids ./ids-main.json
 *
 *   # Aplicar borrado (solo con visto bueno escrito de Russbel):
 *   npx ts-node scripts/ops/cleanup-test-data.ts --env develop --ids ./ids-dev.json --apply --actor russbel
 *
 * Seguridad:
 * - Modo por defecto: dry-run. Solo borra con `--apply` y `--env` explícito.
 * - Doble validación: el ID debe estar en `--ids` Y llevar marcador PRUEBA/QA.
 * - Exporta copia de seguridad JSON antes de borrar; nunca borra `audit_events`;
 *   no reinicia `branch_contract_sequences` automáticamente.
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { Storage } from '@google-cloud/storage';
import { extractGcsObjectKey } from '../../apps/api/src/common/storage/gcs-url.helper';
import {
  buildCleanupPlan,
  discoverTestDataIds,
  executeCleanupPlan,
  validateCleanupArgs,
  type CleanupInputIds,
} from './cleanup-test-data.lib';

function parseCliArgs(argv: string[]) {
  let env: string | undefined;
  let idsPath: string | undefined;
  let apply = false;
  let discover = false;
  let actor = process.env.USER ?? 'ops-script';
  let outputDir = path.resolve(process.cwd(), 'ops-cleanup-reports');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--env') env = argv[++i];
    else if (arg === '--ids') idsPath = argv[++i];
    else if (arg === '--apply') apply = true;
    else if (arg === '--discover') discover = true;
    else if (arg === '--actor') actor = argv[++i];
    else if (arg === '--out') outputDir = path.resolve(argv[++i]);
  }
  return { ...validateCleanupArgs({ env, apply, idsPath, discover }), actor, outputDir };
}

async function deleteStorageUrls(urls: string[]): Promise<{ deleted: number; orphansRemaining: number }> {
  if (urls.length === 0) return { deleted: 0, orphansRemaining: 0 };
  const bucketName = process.env.GCS_BUCKET_NAME;
  let storage: Storage | null = null;
  if (bucketName) {
    const clientEmail = process.env.GCS_CLIENT_EMAIL ?? process.env.FIREBASE_CLIENT_EMAIL;
    const privateKey = (process.env.GCS_PRIVATE_KEY ?? process.env.FIREBASE_PRIVATE_KEY)?.replace(/\\n/g, '\n');
    storage = new Storage({
      projectId: process.env.FIREBASE_PROJECT_ID,
      ...(clientEmail && privateKey ? { credentials: { client_email: clientEmail, private_key: privateKey } } : {}),
    });
  }

  let deleted = 0;
  let orphansRemaining = 0;
  for (const url of urls) {
    if (bucketName && storage) {
      const key = extractGcsObjectKey(url, bucketName);
      if (key) {
        const file = storage.bucket(bucketName).file(key);
        await file.delete({ ignoreNotFound: true });
        const [exists] = await file.exists();
        if (exists) orphansRemaining += 1;
        else deleted += 1;
        continue;
      }
    }
    orphansRemaining += 1;
  }
  return { deleted, orphansRemaining };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const prisma = new PrismaClient();
  try {
    let inputIds: CleanupInputIds;
    if (opts.discover) {
      const discovered = await discoverTestDataIds(prisma);
      inputIds = discovered.ids;
      console.log(JSON.stringify({ discoveredByCustomer: discovered.groupedByCustomer }, null, 2));
    } else {
      inputIds = JSON.parse(fs.readFileSync(opts.idsPath!, 'utf8')) as CleanupInputIds;
    }

    const { plan, backupRecords } = await buildCleanupPlan(
      prisma,
      opts.env,
      inputIds,
      opts.apply ? 'apply' : 'dry-run',
    );
    const result = await executeCleanupPlan(prisma, plan, backupRecords, {
      actorUserId: opts.actor,
      outputDir: opts.outputDir,
      deleteStorageObjects: opts.apply ? deleteStorageUrls : undefined,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[cleanup-test-data] Error:', err);
    process.exitCode = 1;
  });
}
