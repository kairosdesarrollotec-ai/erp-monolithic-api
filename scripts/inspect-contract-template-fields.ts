/**
 * Script de solo lectura (T2a) para inspeccionar campos AcroForm y número de páginas
 * de una plantilla PDF de contrato con `pdf-lib`.
 *
 * NO escribe nada en base de datos ni en GCS.
 *
 * Modos de uso:
 *   1) Archivo local:
 *      npm run inspect:contract-template -- /ruta/a/plantilla.pdf
 *      npm run inspect:contract-template -- --file /ruta/a/plantilla.pdf
 *
 *   2) Plantilla en BD + GCS (requiere DATABASE_URL y credenciales GCS por entorno, p. ej.
 *      GOOGLE_APPLICATION_CREDENTIALS o ADC + GCS_TEMPLATES_BUCKET):
 *      npm run inspect:contract-template -- --template-id <UUID>
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { PrismaClient } from '@prisma/client';
import { Storage } from '@google-cloud/storage';
import { extractGcsObjectKey } from '../apps/api/src/common/storage/gcs-url.helper';

interface CliArgs {
  filePath?: string;
  templateId?: string;
  json: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--json') {
      args.json = true;
    } else if (token === '--file' || token === '-f') {
      args.filePath = argv[++i];
    } else if (token === '--template-id' || token === '-t') {
      args.templateId = argv[++i];
    } else if (!token.startsWith('-') && !args.filePath && !args.templateId) {
      args.filePath = token;
    }
  }
  return args;
}

function usage(): string {
  return [
    'Uso (solo lectura):',
    '  npm run inspect:contract-template -- <ruta-local.pdf> [--json]',
    '  npm run inspect:contract-template -- --file <ruta-local.pdf> [--json]',
    '  npm run inspect:contract-template -- --template-id <UUID> [--json]',
    '',
    'Variables de entorno para --template-id:',
    '  DATABASE_URL (PostgreSQL lectura de tabla templates)',
    '  GCS_TEMPLATES_BUCKET (opcional si la URL ya incluye bucket)',
    '  GOOGLE_APPLICATION_CREDENTIALS o Application Default Credentials (ADC)',
  ].join('\n');
}

async function loadPdfFromTemplateId(templateId: string): Promise<{ source: string; bytes: Buffer }> {
  if (!process.env.DATABASE_URL) {
    throw new Error('Falta DATABASE_URL en el entorno para consultar la plantilla por --template-id.');
  }
  const prisma = new PrismaClient();
  try {
    const template = await prisma.template.findUnique({
      where: { id: templateId },
      select: {
        id: true,
        name: true,
        type: true,
        version: true,
        documentFormat: true,
        documentUrl: true,
      },
    });
    if (!template) {
      throw new Error(`No existe ninguna plantilla con id=${templateId}.`);
    }
    if (!template.documentUrl) {
      throw new Error(`La plantilla ${templateId} no tiene documentUrl registrado.`);
    }
    const format = template.documentFormat?.toUpperCase();
    if (format === 'DOCX' || /\.docx(\?.*)?$/i.test(template.documentUrl)) {
      throw new Error(
        `La plantilla ${templateId} está en formato DOCX (${template.documentUrl}); este inspector solo analiza archivos PDF.`,
      );
    }

    const bucketFromUrl = (() => {
      const gsMatch = /^gs:\/\/([^/]+)\/(.+)$/.exec(template.documentUrl);
      if (gsMatch) return gsMatch[1];
      const httpsMatch = /^https:\/\/storage\.googleapis\.com\/([^/]+)\/(.+)$/.exec(template.documentUrl);
      if (httpsMatch) return httpsMatch[1];
      return undefined;
    })();
    const bucketName = process.env.GCS_TEMPLATES_BUCKET || bucketFromUrl;
    if (!bucketName) {
      throw new Error('No se pudo determinar el bucket GCS (define GCS_TEMPLATES_BUCKET en el entorno).');
    }

    const objectKey = extractGcsObjectKey(template.documentUrl, bucketName);
    if (!objectKey) {
      throw new Error('No se pudo extraer la ruta del objeto GCS desde documentUrl de la plantilla.');
    }

    const storage = new Storage();
    const [downloaded] = await storage.bucket(bucketName).file(objectKey).download();
    return {
      source: `template:${template.id} (${template.type} v${template.version}, ${template.name})`,
      bytes: downloaded,
    };
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.filePath && !args.templateId) {
    console.error(usage());
    process.exit(1);
  }
  if (args.filePath && args.templateId) {
    console.error('Indica solo una fuente: ruta local (--file) o --template-id, no ambas.\n');
    console.error(usage());
    process.exit(1);
  }

  let source: string;
  let bytes: Buffer;
  if (args.filePath) {
    const resolved = path.resolve(args.filePath);
    bytes = await fs.readFile(resolved);
    source = resolved;
  } else {
    const loaded = await loadPdfFromTemplateId(args.templateId!);
    source = loaded.source;
    bytes = loaded.bytes;
  }

  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();

  let fields: Array<{ name: string; type: string }> = [];
  try {
    const form = pdfDoc.getForm();
    fields = form.getFields().map((field) => ({
      name: field.getName(),
      type: field.constructor.name,
    }));
  } catch {
    fields = [];
  }

  const report = {
    source,
    pageCount,
    fieldCount: fields.length,
    fields,
  };

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`Origen:  ${report.source}`);
  console.log(`Páginas: ${report.pageCount}`);
  console.log(`Campos AcroForm (${report.fieldCount}):`);
  if (report.fields.length === 0) {
    console.log('  (ninguno)');
  } else {
    for (const f of report.fields) {
      console.log(`  - ${f.name} [${f.type}]`);
    }
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exit(1);
});
