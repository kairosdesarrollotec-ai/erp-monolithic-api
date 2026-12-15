import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, DestinationRouteType } from '@prisma/client';
import { normalizePlateForLookup } from '../src/modules/fleet/domain/plate-normalizer';

export interface ParsedDestinationRow {
  province: string;
  district: string;
  distanceKm: number | null;
  routeType: DestinationRouteType;
  allowAllVehicles: boolean;
  recommendedRaw: string;
  needsReview: boolean;
  reviewNote: string | null;
}

const SUSPICIOUS_DISTANCE_KEYS = new Map<string, string>([
  ['Cangallo|María Parado de Bellido', 'Distancia 0 km sospechosa en tabla VR-GA-TD-VS.2 (confirmar con Fiorella).'],
  ['Huanca Sancos|Sancos', 'Distancia 378 km repetida entre Huanca Sancos y Lucanas (confirmar con Fiorella).'],
  ['Lucanas|Sancos', 'Distancia 378 km repetida entre Huanca Sancos y Lucanas (confirmar con Fiorella).'],
  ['Parinacochas|Coracora', 'Distancia 378 km sospechosa en tabla VR-GA-TD-VS.2 (confirmar con Fiorella).'],
  ['Víctor Fajardo|Colca', 'Distancia 780 km sospechosa en tabla VR-GA-TD-VS.2 (confirmar con Fiorella).'],
  ['Vilcas Huamán|Concepción', 'Distancia 286 km sospechosa en tabla VR-GA-TD-VS.2 (confirmar con Fiorella).'],
  ['Lucanas|Puquio', 'Distancia 286 km sospechosa en tabla VR-GA-TD-VS.2 (confirmar con Fiorella).'],
]);

const TROCHA_TODOS_REVIEW_KEYS = new Set<string>([
  'Huamanga|Quinua',
  'Huamanga|San José de Ticllas',
  'Huamanga|Socos',
  'Huamanga|Vinchos',
  'Cangallo|Cangallo',
  'Cangallo|Chuschi',
]);

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function mapRouteType(raw: string): DestinationRouteType {
  const normalized = raw.trim().toUpperCase();
  const hasTrocha = normalized.includes('TROCHA');
  const hasPista = normalized.includes('PISTA');
  if (hasTrocha && hasPista) return 'MIXTA';
  if (hasTrocha) return 'TROCHA';
  return 'PISTA';
}

export function parseDestinationsCsv(csvContent: string): ParsedDestinationRow[] {
  const lines = csvContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length <= 1) return [];

  const rows: ParsedDestinationRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const [province, district, distanceRaw, routeRaw, recommendedRaw] = splitCsvLine(lines[i]);
    if (!province || !district) continue;

    const distanceKm = distanceRaw && /^\d+$/.test(distanceRaw) ? Number.parseInt(distanceRaw, 10) : null;
    const routeType = mapRouteType(routeRaw ?? 'Pista');
    const recUpper = (recommendedRaw ?? 'TODOS').trim().toUpperCase();
    const allowAllVehicles = recUpper === 'TODOS' || recUpper === '';

    const key = `${province}|${district}`;
    const notes: string[] = [];
    if (distanceKm === null) {
      notes.push('Distancia (km) pendiente de completar en tabla VR-GA-TD-VS.2 (confirmar con Fiorella).');
    }
    const suspicious = SUSPICIOUS_DISTANCE_KEYS.get(key);
    if (suspicious) notes.push(suspicious);
    if (TROCHA_TODOS_REVIEW_KEYS.has(key)) {
      notes.push('Figura como Trocha con TODOS los vehículos (confirmar con Fiorella).');
    }

    rows.push({
      province,
      district,
      distanceKm,
      routeType,
      allowAllVehicles,
      recommendedRaw: recommendedRaw ?? 'TODOS',
      needsReview: notes.length > 0,
      reviewNote: notes.length > 0 ? notes.join(' ') : null,
    });
  }
  return rows;
}

/**
 * Extrae las placas esperadas desde la columna «Vehículo Recomendable»:
 * - "HILUX DOY-704, COLORADO BUH-937" -> ['DOY-704', 'BUH-937']
 * - "TOYOTA HILUX, COLORADO BUH-937" -> ['DOY-704', 'BUH-937'] (Hilux de la flota + Colorado BUH-937)
 */
export function resolveExpectedPlates(recommendedRaw: string): string[] {
  const upper = recommendedRaw.toUpperCase();
  if (upper.trim() === 'TODOS') return [];
  const plateMatches = upper.match(/[A-Z0-9]{3}-[A-Z0-9]{3}/g) ?? [];
  const plates = new Set<string>(plateMatches.map((p) => normalizePlateForLookup(p)));
  if (upper.includes('HILUX') && !Array.from(plates).includes('DOY-704')) {
    plates.add('DOY-704');
  }
  return Array.from(plates);
}

export interface SeedDestinationsResult {
  totalRows: number;
  provincesCount: number;
  upserted: number;
  vehicleLinksCreated: number;
  warnings: string[];
}

export async function seedDestinations(
  prisma: PrismaClient,
  options?: { csvPath?: string; logger?: Pick<Console, 'warn' | 'log'> },
): Promise<SeedDestinationsResult> {
  const defaultPath = fs.existsSync(path.resolve(process.cwd(), 'prisma/data/destinos_ayacucho.csv'))
    ? path.resolve(process.cwd(), 'prisma/data/destinos_ayacucho.csv')
    : path.resolve(process.cwd(), 'apps/api/prisma/data/destinos_ayacucho.csv');
  const csvPath = options?.csvPath ?? defaultPath;
  const logger = options?.logger ?? console;
  const content = fs.readFileSync(csvPath, 'utf8');
  const rows = parseDestinationsCsv(content);

  // Precargar vehículos una sola vez para enlazar por placa normalizada (O/0 tolerante).
  const allVehicles = await prisma.vehicle.findMany({
    select: { id: true, plate: true, brand: true, model: true },
  });
  const vehicleIdsByNormalizedPlate = new Map<string, string[]>();
  for (const v of allVehicles) {
    const norm = normalizePlateForLookup(v.plate);
    const list = vehicleIdsByNormalizedPlate.get(norm) ?? [];
    list.push(v.id);
    vehicleIdsByNormalizedPlate.set(norm, list);
  }

  const missingPlatesWarned = new Set<string>();
  const warnings: string[] = [];
  const provinces = new Set<string>();
  let upserted = 0;
  let vehicleLinksCreated = 0;

  for (const row of rows) {
    provinces.add(row.province);
    const dest = await prisma.destination.upsert({
      where: {
        destinations_province_district_unique: {
          province: row.province,
          district: row.district,
        },
      },
      create: {
        province: row.province,
        district: row.district,
        distanceKm: row.distanceKm,
        routeType: row.routeType,
        allowAllVehicles: row.allowAllVehicles,
        active: true,
        needsReview: row.needsReview,
        reviewNote: row.reviewNote,
      },
      update: {
        distanceKm: row.distanceKm,
        routeType: row.routeType,
        allowAllVehicles: row.allowAllVehicles,
        needsReview: row.needsReview,
        reviewNote: row.reviewNote,
      },
      select: { id: true },
    });
    upserted += 1;

    if (!row.allowAllVehicles) {
      const expectedPlates = resolveExpectedPlates(row.recommendedRaw);
      const matchedIds = new Set<string>();
      for (const expectedPlate of expectedPlates) {
        const ids = vehicleIdsByNormalizedPlate.get(expectedPlate) ?? [];
        if (ids.length === 0) {
          if (!missingPlatesWarned.has(expectedPlate)) {
            missingPlatesWarned.add(expectedPlate);
            const msg = `[seed-destinations] Advertencia: no se encontró vehículo con placa normalizada ${expectedPlate} en la tabla vehicles; se continúa sin fallar.`;
            warnings.push(msg);
            logger.warn(msg);
          }
        } else {
          for (const id of ids) matchedIds.add(id);
        }
      }

      if (matchedIds.size > 0) {
        const created = await prisma.destinationAuthorizedVehicle.createMany({
          data: Array.from(matchedIds).map((vehicleId) => ({
            destinationId: dest.id,
            vehicleId,
          })),
          skipDuplicates: true,
        });
        vehicleLinksCreated += created.count;
      }
    }
  }

  return {
    totalRows: rows.length,
    provincesCount: provinces.size,
    upserted,
    vehicleLinksCreated,
    warnings,
  };
}

if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const prisma = new PrismaClient();
  seedDestinations(prisma)
    .then((res) => {
      console.log(
        `[seed-destinations] Completado: ${res.upserted} destinos (${res.provincesCount} provincias), ${res.vehicleLinksCreated} enlaces de vehículos, ${res.warnings.length} advertencias.`,
      );
    })
    .catch((err) => {
      console.error('[seed-destinations] Error:', err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
