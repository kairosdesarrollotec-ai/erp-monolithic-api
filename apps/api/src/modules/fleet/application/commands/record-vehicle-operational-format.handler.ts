import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import {
  DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS,
  isTransientDatabaseError,
  runWithTransientDbRetry,
} from '../../../../common/persistence/prisma-transient-retry';
import { FleetAccessService } from '../services/fleet-access.service';
import { FORMAT_REMINDER_CADENCE_DAYS, isValidOperationalFormat, VehicleOperationalFormatType } from '../../domain/vehicle-operational-format';
import {
  FuelLinesOutOfRangeError,
  FuelMaxLinesRequiredError,
  ReturnOdometerBelowDeliveryError,
} from '../../domain/fleet-errors';
import { computeReminderDueDateLima } from '../../../../common/time/lima-time';
import { computeNextFiviDueDate } from '../../domain/fivi-schedule';
import { findFiviStructureErrors, isFiviNewFormat } from '../../domain/fivi-structure';
import { VehicleObservationRioService } from '../services/vehicle-observation-rio.service';
import { deriveOperationalRecordDetail } from '../../domain/vehicle-operational-record-detail';
import { RecordVehicleOperationalFormatCommand } from './record-vehicle-operational-format.command';

export interface VehicleOperationalRecordResult {
  id: string;
  vehicleId: string;
  formatType: string;
  processType: string | null;
  processId: string | null;
  odometerKm: number | null;
  fuelLevelLines: number | null;
  data: Record<string, unknown>;
  observations: string | null;
  /** Texto de detalle derivado (observaciones o datos del formato); null si no hay. */
  detail: string | null;
  observationStatus?: string | null;
  severityGrade?: string | null;
  sourceFormatType?: string | null;
  sourceRecordId?: string | null;
  sourceZone?: string | null;
  subsanacionAction?: string | null;
  subsanatedBy?: string | null;
  subsanatedByEmail?: string | null;
  subsanatedByName?: string | null;
  subsanatedAt?: Date | null;
  performedBy: string;
  performedByEmail?: string | null;
  performedByName?: string | null;
  performedAt: Date;
  createdAt: Date;
  documentUrl?: string | null;
}

interface BadConditionFinding {
  zone: string;
  itemKey?: string;
  observation: string;
}

const FIV_ITEM_ZONE_MAP: Record<string, string> = {
  fiv_puertas_capo_cajuela: 'EXTERIORES',
  fiv_pintura_detalles: 'EXTERIORES',
  fiv_faros_luces: 'EXTERIORES',
  fiv_vidrios_faros: 'EXTERIORES',
  fiv_parabrisas: 'EXTERIORES',
  fiv_limpiaparabrisas: 'EXTERIORES',
  fiv_llantas_estado: 'EXTERIORES',
  fiv_presion_llantas: 'EXTERIORES',
  fiv_llanta_repuesto_equipo: 'EXTERIORES',
  fiv_retrovisores: 'EXTERIORES',
  fiv_limpieza_interior: 'LIMPIEZA',
  fiv_limpieza_exterior: 'LIMPIEZA',
  fiv_kit_emergencia_presencia: 'KIT',
  fiv_motor_aceite: 'MOTOR_MECANICA',
  fiv_fugas_fluidos: 'MOTOR_MECANICA',
  fiv_bateria_fijacion_bornes: 'MOTOR_MECANICA',
  fiv_bateria_codigo: 'MOTOR_MECANICA',
  fiv_refrigerante_nivel: 'MOTOR_MECANICA',
  fiv_agua_limpiaparabrisas: 'MOTOR_MECANICA',
  fiv_asientos_estado: 'INTERIOR',
  fiv_cinturones_seguridad: 'INTERIOR',
  fiv_tablero_indicadores: 'INTERIOR',
  fiv_controles_volante: 'INTERIOR',
  fiv_climatizacion: 'INTERIOR',
  fiv_radio_sonido: 'INTERIOR',
  fiv_vidrios_electricos: 'INTERIOR',
  fiv_chasis_fugas: 'PARTE_BAJA',
  fiv_chasis_danos: 'PARTE_BAJA',
  fiv_chasis_cables_flojos: 'PARTE_BAJA',
  fiv_placas_coincidencia: 'DOCUMENTACION_LEGAL',
  fiv_tarjeta_propiedad: 'DOCUMENTACION_LEGAL',
  fiv_revision_tecnica_vigente: 'DOCUMENTACION_LEGAL',
  fiv_soat_vigente: 'DOCUMENTACION_LEGAL',
  fiv_prueba_movimiento: 'PRUEBA_CONDUCCION',
  fiv_arranque_motor: 'PRUEBA_CONDUCCION',
  fiv_desempeno_frenos: 'PRUEBA_CONDUCCION',
  fiv_rendimiento_motor: 'PRUEBA_CONDUCCION',
  fiv_direccion_alineacion: 'PRUEBA_CONDUCCION',
  fiv_suspension_ruidos: 'PRUEBA_CONDUCCION',
};

export const MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH = 5;
const FIVI_REPORTED_FAULTS_ZONE = 'FALLAS_REPORTADAS';
const MAX_FIVI_REPORTED_FAULTS = 20;
const TECHNICAL_GRID_ZONE = 'INSPECCION_TECNICA';
/** Formatos donde una observación escrita genera RIO (ítem 69) y la zona con que se registra. */
const OBSERVATION_RIO_ZONE_BY_FORMAT: Record<string, string> = {
  FORMATO_06_RNC: 'COMBUSTIBLE_KILOMETRAJE',
  FORMATO_07_RLV: 'LIMPIEZA',
  FORMATO_09_MANTENIMIENTO: 'MANTENIMIENTO',
  FORMATO_03_FITVM: TECHNICAL_GRID_ZONE,
  FORMATO_04_FIVUN: TECHNICAL_GRID_ZONE,
};

const METADATA_DATA_KEYS = new Set([
  'zoneObservations',
  'observacionesPorZona',
  'itemObservations',
  'observacionesPorItem',
  'items',
]);

interface NormalizedBadItem {
  itemKey: string;
  zone: string;
  observation: string;
}

/**
 * Ítem 69 (RIO automático desde todos los formatos): FITVM y FIVUN guardan la grilla técnica en `data.inspeccionItems`
 * (B / M / NA). Si algún ítem queda en M, se exige la observación general (mínimo 5 caracteres) y se crea un único
 * registro del RIO con los ítems afectados.
 */
function validateTechnicalGridFindings(rawData: Record<string, unknown>): {
  findings: BadConditionFinding[];
  normalizedData: Record<string, unknown>;
} {
  const grid = rawData.inspeccionItems;
  if (!grid || typeof grid !== 'object' || Array.isArray(grid)) {
    return { findings: [], normalizedData: rawData };
  }
  const badKeys = Object.entries(grid as Record<string, unknown>)
    .filter(([, value]) => {
      if (value === 'M') return true;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const obj = value as Record<string, unknown>;
        return obj.status === 'M' || obj.value === 'M';
      }
      return false;
    })
    .map(([key]) => key);
  if (badKeys.length === 0) {
    return { findings: [], normalizedData: rawData };
  }
  const observation = typeof rawData.observaciones === 'string' ? rawData.observaciones.trim() : '';
  if (observation.length < MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH) {
    throw new UnprocessableEntityException({
      code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED',
      detail: `Los ítems marcados en mal estado (M) requieren una observación de al menos ${MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH} caracteres: ${badKeys.join(', ')}.`,
      items: badKeys,
      retryable: false,
    });
  }
  return {
    findings: [{ zone: TECHNICAL_GRID_ZONE, itemKey: badKeys.join(', '), observation }],
    normalizedData: rawData,
  };
}

function hasPhotoReference(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateAndNormalizeBadConditionItems(
  formatType: string,
  rawData: Record<string, unknown>,
): { findings: BadConditionFinding[]; normalizedData: Record<string, unknown> } {
  const isFiv = formatType === 'FORMATO_02_FIV' || formatType === 'FORMATO_01_FIVI';
  const isFcke = formatType === 'FORMATO_08_FCKE';
  const isTechnicalGrid = formatType === 'FORMATO_03_FITVM' || formatType === 'FORMATO_04_FIVUN';
  if (isTechnicalGrid) {
    return validateTechnicalGridFindings(rawData);
  }
  if (!isFiv && !isFcke) {
    return { findings: [], normalizedData: rawData };
  }

  const zoneObs = (rawData.zoneObservations ?? rawData.observacionesPorZona ?? {}) as Record<string, unknown>;
  const itemObsSource = (rawData.itemObservations ?? rawData.observacionesPorItem ?? {}) as Record<string, unknown>;
  const normalizedItemObs: Record<string, string> = {};
  for (const [k, v] of Object.entries(itemObsSource)) {
    if (typeof v === 'string') {
      normalizedItemObs[k] = v;
    }
  }

  const badItems: NormalizedBadItem[] = [];
  const missingItems: string[] = [];

  const checkItem = (itemKey: string, inlineObs?: unknown) => {
    const zone = isFcke ? 'KIT' : (FIV_ITEM_ZONE_MAP[itemKey] ?? 'EXTERIORES');
    const inlineStr = typeof inlineObs === 'string' ? inlineObs.trim() : '';
    const itemMapStr = typeof normalizedItemObs[itemKey] === 'string' ? normalizedItemObs[itemKey].trim() : '';
    const zoneMapStr = isFiv && typeof zoneObs[zone] === 'string' ? (zoneObs[zone] as string).trim() : '';

    const resolved = inlineStr || itemMapStr || zoneMapStr;
    if (resolved.length < MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH) {
      missingItems.push(itemKey);
      return;
    }
    if (inlineStr) {
      normalizedItemObs[itemKey] = inlineStr;
    } else if (!normalizedItemObs[itemKey] && itemMapStr) {
      normalizedItemObs[itemKey] = itemMapStr;
    }
    badItems.push({ itemKey, zone, observation: resolved });
  };

  // 1. Ítems planos (`key: 'M'`) u objeto por ítem (`key: { status|value: 'M', observation: '...' }`)
  for (const [key, val] of Object.entries(rawData)) {
    if (METADATA_DATA_KEYS.has(key)) continue;
    if (val === 'M') {
      checkItem(key);
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      const obj = val as Record<string, unknown>;
      if (obj.status === 'M' || obj.value === 'M') {
        checkItem(key, obj.observation ?? obj.observacion);
      }
    }
  }

  // 2. Arreglo opcional `data.items: [{ key|itemKey, status|value: 'M', observation }]`
  if (Array.isArray(rawData.items)) {
    for (const entry of rawData.items) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const status = obj.status ?? obj.value;
      const itemKey = typeof obj.key === 'string' ? obj.key : typeof obj.itemKey === 'string' ? obj.itemKey : null;
      if (status === 'M' && itemKey) {
        checkItem(itemKey, obj.observation ?? obj.observacion);
      }
    }
  }

  if (missingItems.length > 0) {
    const uniqueMissing = Array.from(new Set(missingItems));
    throw new UnprocessableEntityException({
      code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED',
      detail: `Los ítems marcados en mal estado (M) requieren una observación de al menos ${MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH} caracteres: ${uniqueMissing.join(', ')}.`,
      items: uniqueMissing,
      retryable: false,
    });
  }

  const findings: BadConditionFinding[] = [];
  if (formatType === 'FORMATO_01_FIVI') {
    // Ítem 45 (17-dic): en el FIVI son obligatorias solo la foto del odómetro y la del combustible.
    const hasOdometerPhoto = hasPhotoReference(rawData.odometerPhotoUrl ?? rawData.fotoOdometroUrl);
    const hasFuelPhoto = hasPhotoReference(rawData.fuelPhotoUrl ?? rawData.fuelLevelPhotoUrl);
    if (!hasOdometerPhoto || !hasFuelPhoto) {
      const missingZones: Array<'FUEL_LEVEL' | 'ODOMETER'> = [];
      if (!hasFuelPhoto) missingZones.push('FUEL_LEVEL');
      if (!hasOdometerPhoto) missingZones.push('ODOMETER');
      throw new BadRequestException({
        code: 'FIVI_PHOTOS_REQUIRED',
        detail:
          missingZones.length === 2
            ? 'El FIVI requiere las fotos obligatorias del odómetro y del nivel de combustible.'
            : missingZones[0] === 'FUEL_LEVEL'
              ? 'El FIVI requiere la foto obligatoria del nivel de combustible.'
              : 'El FIVI requiere la foto obligatoria del odómetro.',
        missingZones,
        retryable: false,
      });
    }
    // Formato nuevo (VS.07): con `horaInicioInspeccion` se exige la estructura completa, igual que la web.
    if (isFiviNewFormat(rawData)) {
      const invalidFields = findFiviStructureErrors(rawData);
      if (invalidFields.length > 0) {
        throw new BadRequestException({
          code: 'FIVI_INVALID_STRUCTURE',
          detail: `El FIVI tiene campos faltantes o inválidos: ${invalidFields.join(', ')}.`,
          fields: invalidFields,
          retryable: false,
        });
      }
    }
    // Ítem 70: «Fallas o detalles a reportar» del FIVI va directo a la descripción de la observación del RIO.
    // 23-dic: las fallas se reportan una por una (`fallasLista`): cada una genera su propio RIO. `fallasReportar`
    // (texto único) sigue aceptándose para clientes anteriores y solo se usa si no llega la lista.
    const faultList = Array.isArray(rawData.fallasLista)
      ? rawData.fallasLista.filter((f): f is string => typeof f === 'string').map((f) => f.trim()).filter((f) => f.length > 0)
      : [];
    if (faultList.length > MAX_FIVI_REPORTED_FAULTS) {
      throw new UnprocessableEntityException({
        code: 'FIVI_FAULTS_LIMIT_EXCEEDED',
        detail: `El FIVI admite como máximo ${MAX_FIVI_REPORTED_FAULTS} fallas por inspección.`,
        items: ['fallasLista'],
        retryable: false,
      });
    }
    if (faultList.length > 0) {
      if (faultList.some((f) => f.length < MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH)) {
        throw new UnprocessableEntityException({
          code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED',
          detail: `Cada falla a reportar requiere al menos ${MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH} caracteres.`,
          items: ['fallasLista'],
          retryable: false,
        });
      }
      faultList.forEach((observation, index) => {
        // Zona distinta por falla: el RIO automático se deduplica por registro de origen y zona.
        findings.push({ zone: `${FIVI_REPORTED_FAULTS_ZONE}_${index + 1}`, itemKey: `falla_${index + 1}`, observation });
      });
    } else {
      const reported = typeof rawData.fallasReportar === 'string' ? rawData.fallasReportar.trim() : '';
      if (reported.length > 0 && reported.length < MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH) {
        throw new UnprocessableEntityException({
          code: 'CHECKLIST_ITEM_OBSERVATION_REQUIRED',
          detail: `La falla o detalle a reportar requiere al menos ${MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH} caracteres.`,
          items: ['fallasReportar'],
          retryable: false,
        });
      }
      if (reported.length >= MIN_CHECKLIST_ITEM_OBSERVATION_LENGTH) {
        findings.push({ zone: FIVI_REPORTED_FAULTS_ZONE, itemKey: 'fallasReportar', observation: reported });
      }
    }
  }
  if (isFiv) {
    const groupedByZone = new Map<string, { items: string[]; obsSet: Set<string> }>();
    for (const item of badItems) {
      const group = groupedByZone.get(item.zone) ?? { items: [], obsSet: new Set<string>() };
      group.items.push(item.itemKey);
      group.obsSet.add(item.observation);
      groupedByZone.set(item.zone, group);
    }
    for (const [zone, group] of groupedByZone.entries()) {
      findings.push({
        zone,
        itemKey: group.items.join(', '),
        observation: Array.from(group.obsSet).join(' | '),
      });
    }
  } else if (isFcke) {
    for (const item of badItems) {
      findings.push({
        zone: 'KIT',
        itemKey: item.itemKey,
        observation: item.observation,
      });
    }
  }

  const normalizedData: Record<string, unknown> =
    Object.keys(normalizedItemObs).length > 0
      ? { ...rawData, itemObservations: normalizedItemObs }
      : rawData;

  return { findings, normalizedData };
}

@Injectable()
export class RecordVehicleOperationalFormatHandler {
  private readonly logger = new Logger(RecordVehicleOperationalFormatHandler.name);
  private readonly retryDelaysMs: readonly number[];
  private readonly observationRio = new VehicleObservationRioService();

  constructor(
    private readonly access: FleetAccessService,
    private readonly prisma: PrismaService,
    private readonly clock: ClockPort,
    @Optional() retryDelaysMs?: readonly number[],
  ) {
    this.retryDelaysMs = retryDelaysMs ?? DEFAULT_TRANSIENT_DB_RETRY_DELAYS_MS;
  }

  async execute(command: RecordVehicleOperationalFormatCommand): Promise<VehicleOperationalRecordResult> {
    if (!isValidOperationalFormat(command.formatType)) {
      throw new BadRequestException({
        code: 'INVALID_OPERATIONAL_FORMAT',
        detail: `El formato operativo "${command.formatType}" no es válido.`,
        retryable: false,
      });
    }

    const { scope } = await this.access.authorize(
      {
        firebaseUid: command.firebaseUid,
        companyId: command.companyId,
        branchId: command.branchId,
      },
      'REGISTER_VEHICLE_OPERATIONAL_FORMAT',
    );

    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: command.vehicleId,
        operatingCompanyId: scope.operatingCompanyId,
      },
    });

    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: 'Vehículo no encontrado en la empresa.',
        retryable: false,
      });
    }

    const now = this.clock.now();
    const performedAt = command.performedAt ?? now;

    const isRio = command.formatType === 'FORMATO_05_RIO';
    const isRnc = command.formatType === 'FORMATO_06_RNC';
    const rawData = (command.data ?? {}) as Record<string, unknown>;
    const rioDesc = (typeof rawData.descripcion === 'string' && rawData.descripcion.trim()) || null;
    const finalObservations = command.observations?.trim() || rioDesc || null;

    const parseOptionalFiniteNumber = (val: unknown): number | null | 'INVALID' => {
      if (val === undefined || val === null || val === '') return null;
      if (typeof val === 'number') return Number.isFinite(val) ? val : 'INVALID';
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) return null;
        const num = Number(trimmed);
        return Number.isFinite(num) ? num : 'INVALID';
      }
      return 'INVALID';
    };

    const parsedDataFuelLines = parseOptionalFiniteNumber(rawData.rnc_nivel_combustible_lineas);
    const parsedDataOdometer = parseOptionalFiniteNumber(rawData.rnc_odometro_km ?? rawData.odometerKm);
    let effectiveFuelLevelLines: number | null =
      command.fuelLevelLines !== undefined && command.fuelLevelLines !== null
        ? command.fuelLevelLines
        : typeof parsedDataFuelLines === 'number'
          ? parsedDataFuelLines
          : null;
    const effectiveOdometerKm: number | null =
      command.odometerKm !== undefined && command.odometerKm !== null
        ? command.odometerKm
        : typeof parsedDataOdometer === 'number'
          ? parsedDataOdometer
          : null;

    if (isRnc) {
      // 2026-12-04: el máximo de líneas por vehículo es obligatorio para registrar RNC (no asumir 16).
      const vehicleFuelMaxLines = (vehicle as { fuelMaxLines?: number | null }).fuelMaxLines ?? null;
      if (vehicleFuelMaxLines === null || vehicleFuelMaxLines === undefined) {
        const vehicleLabel = [vehicle.brand, vehicle.model, vehicle.plate].filter(Boolean).join(' ').trim() || vehicle.id;
        throw new FuelMaxLinesRequiredError(
          `El vehículo ${vehicleLabel} no tiene configurado el «Máximo de líneas del medidor de combustible». Complétalo en Flota → Editar vehículo antes de registrar el RNC.`,
          { vehicleId: vehicle.id, plate: vehicle.plate, missingField: 'fuelMaxLines' },
        );
      }

      // Validar rango [0, vehicle.fuelMaxLines] tanto para fuelLevelLines como para data.rnc_nivel_combustible_lineas.
      if (parsedDataFuelLines === 'INVALID') {
        throw new FuelLinesOutOfRangeError(rawData.rnc_nivel_combustible_lineas, vehicleFuelMaxLines);
      }
      const candidatesToValidate: number[] = [];
      if (command.fuelLevelLines !== undefined && command.fuelLevelLines !== null) {
        candidatesToValidate.push(command.fuelLevelLines);
      }
      if (typeof parsedDataFuelLines === 'number') {
        candidatesToValidate.push(parsedDataFuelLines);
      }
      for (const candidate of candidatesToValidate) {
        if (!Number.isInteger(candidate) || candidate < 0 || candidate > vehicleFuelMaxLines) {
          throw new FuelLinesOutOfRangeError(candidate, vehicleFuelMaxLines);
        }
      }
      if (effectiveFuelLevelLines === null && typeof parsedDataFuelLines === 'number') {
        effectiveFuelLevelLines = parsedDataFuelLines;
      }

      let hasFuelPhoto = Boolean(
        rawData.fuelPhotoUrl ||
          rawData.fuelLevelPhotoUrl ||
          rawData.fotoCombustibleUrl ||
          rawData.fotoNivelCombustibleUrl ||
          rawData.fuelPhoto,
      );
      let hasOdometerPhoto = Boolean(
        rawData.odometerPhotoUrl || rawData.fotoOdometroUrl || rawData.odometerPhoto,
      );

      const normalizedProcessType = command.processType?.trim().toUpperCase() ?? null;
      if (
        (!hasFuelPhoto || !hasOdometerPhoto) &&
        (normalizedProcessType === 'RENTAL' || normalizedProcessType === 'ENTREGA') &&
        command.processId
      ) {
        const rentalEvidences = await this.prisma.rentalEvidence.findMany({
          where: {
            rentalId: command.processId,
            operatingCompanyId: scope.operatingCompanyId,
            type: 'PHOTO',
            zone: { in: ['FUEL_LEVEL', 'ODOMETER'] },
          },
        });
        if (!hasFuelPhoto && rentalEvidences.some((e) => e.zone.trim().toUpperCase() === 'FUEL_LEVEL')) {
          hasFuelPhoto = true;
        }
        if (!hasOdometerPhoto && rentalEvidences.some((e) => e.zone.trim().toUpperCase() === 'ODOMETER')) {
          hasOdometerPhoto = true;
        }
      }

      if (
        (!hasFuelPhoto || !hasOdometerPhoto) &&
        (normalizedProcessType === 'RETURN' || normalizedProcessType === 'DEVOLUCION') &&
        command.processId
      ) {
        const returnEvidences = await this.prisma.returnEvidence.findMany({
          where: {
            returnId: command.processId,
            operatingCompanyId: scope.operatingCompanyId,
            type: 'PHOTO',
            zone: { in: ['FUEL_LEVEL', 'ODOMETER', 'fuel_level', 'odometer'] },
          },
        });
        if (!hasFuelPhoto && returnEvidences.some((e) => e.zone.trim().toUpperCase() === 'FUEL_LEVEL')) {
          hasFuelPhoto = true;
        }
        if (!hasOdometerPhoto && returnEvidences.some((e) => e.zone.trim().toUpperCase() === 'ODOMETER')) {
          hasOdometerPhoto = true;
        }
      }

      if (!hasFuelPhoto || !hasOdometerPhoto) {
        const missingZones: Array<'FUEL_LEVEL' | 'ODOMETER'> = [];
        if (!hasFuelPhoto) missingZones.push('FUEL_LEVEL');
        if (!hasOdometerPhoto) missingZones.push('ODOMETER');

        const detail =
          missingZones.length === 2
            ? 'El registro de combustible (RNC) requiere las fotos obligatorias de nivel de combustible (FUEL_LEVEL) y odómetro (ODOMETER).'
            : missingZones[0] === 'FUEL_LEVEL'
              ? 'El registro de combustible (RNC) requiere la foto obligatoria de nivel de combustible (FUEL_LEVEL).'
              : 'El registro de combustible (RNC) requiere la foto obligatoria de odómetro (ODOMETER).';

        throw new BadRequestException({
          code: 'FUEL_AND_ODOMETER_PHOTOS_REQUIRED',
          detail,
          missingZones,
          retryable: false,
        });
      }

      // 2026-12-04 (DECIDIDO): si el kilometraje del RNC de devolución es menor al de la entrega -> 422 RETURN_ODOMETER_BELOW_DELIVERY.
      if (
        (normalizedProcessType === 'RETURN' || normalizedProcessType === 'DEVOLUCION') &&
        command.processId &&
        effectiveOdometerKm !== null &&
        typeof this.prisma.rentalReturn?.findFirst === 'function' &&
        typeof this.prisma.vehicleOperationalRecord?.findFirst === 'function'
      ) {
        const retRow = await this.prisma.rentalReturn.findFirst({
          where: {
            id: command.processId,
            operatingCompanyId: scope.operatingCompanyId,
          },
          select: { rentalId: true },
        });
        if (retRow?.rentalId) {
          const deliveryRnc = await this.prisma.vehicleOperationalRecord.findFirst({
            where: {
              vehicleId: command.vehicleId,
              operatingCompanyId: scope.operatingCompanyId,
              formatType: 'FORMATO_06_RNC',
              processType: { in: ['RENTAL', 'ENTREGA'] },
              processId: retRow.rentalId,
              odometerKm: { not: null },
            },
            orderBy: { performedAt: 'desc' },
            select: { odometerKm: true },
          });
          if (deliveryRnc?.odometerKm != null && effectiveOdometerKm < deliveryRnc.odometerKm) {
            throw new ReturnOdometerBelowDeliveryError(effectiveOdometerKm, deliveryRnc.odometerKm);
          }
        }
      }
    }

    // API-1 / A5: todo ítem en 'M' de FIV/FIVI/FCKE exige observación de al menos 5 caracteres (422 CHECKLIST_ITEM_OBSERVATION_REQUIRED).
    const { findings: badConditionFindings, normalizedData } = validateAndNormalizeBadConditionItems(
      command.formatType,
      rawData,
    );

    let observationStatus: string | null = null;
    let severityGrade: string | null = null;
    const subsanatedBy: string | null = null;
    const subsanatedByName: string | null = null;
    const subsanatedAt: Date | null = null;
    const subsanacionAction: string | null = null;

    if (isRio && finalObservations) {
      // Propuesta A: Toda observación de Formato 05 entra siempre como PENDIENTE.
      // Se ignora cualquier valor de data.subsanacion o campo de subsanación enviado al registrar.
      // La subsanación solo se hace mediante el comando SubsanateOperationalObservation con permisos GERENCIA/PLATFORM_ADMIN.
      observationStatus = 'PENDIENTE';
      severityGrade = command.severityGrade ?? 'PENDIENTE_CLASIFICAR';
    }

    let result;
    try {
      // A9 (Hallazgo 19): reintento acotado ante contención transitoria de BD/pool cuando FIV, FCKE y RNC se envían en paralelo.
      result = await runWithTransientDbRetry(
        () =>
          this.prisma.$transaction(async (tx) => {
            const record = await tx.vehicleOperationalRecord.create({
              data: {
                organizationId: scope.organizationId,
                operatingCompanyId: scope.operatingCompanyId,
                branchId: scope.branchId,
                vehicleId: command.vehicleId,
                formatType: command.formatType,
                processType: command.processType ?? null,
                processId: command.processId ?? null,
                odometerKm: effectiveOdometerKm,
                fuelLevelLines: effectiveFuelLevelLines,
                data: normalizedData as Prisma.InputJsonValue,
                observations: finalObservations,
                observationStatus,
                severityGrade,
                subsanatedBy,
                subsanatedByName,
                subsanatedAt,
                subsanacionAction,
                performedBy: command.performedBy,
                performedAt,
              },
            });

            // T6 + API-1 / A5: Creación automática de FORMATO_05_RIO con la observación real por ítem/zona
            if (badConditionFindings.length > 0) {
              for (const finding of badConditionFindings) {
                const existingRio =
                  command.formatType !== 'FORMATO_08_FCKE' && tx.vehicleOperationalRecord.findFirst
                    ? await tx.vehicleOperationalRecord.findFirst({
                        where: {
                          vehicleId: command.vehicleId,
                          formatType: 'FORMATO_05_RIO',
                          sourceRecordId: record.id,
                          sourceZone: finding.zone,
                        },
                      })
                    : null;
                if (!existingRio) {
                  await tx.vehicleOperationalRecord.create({
                    data: {
                      organizationId: scope.organizationId,
                      operatingCompanyId: scope.operatingCompanyId,
                      branchId: scope.branchId,
                      vehicleId: command.vehicleId,
                      formatType: 'FORMATO_05_RIO',
                      processType: command.processType ?? null,
                      processId: command.processId ?? null,
                      odometerKm: command.odometerKm ?? null,
                      fuelLevelLines: command.fuelLevelLines ?? null,
                      data: {
                        autoCreated: true,
                        sourceFormatType: command.formatType,
                        sourceRecordId: record.id,
                        sourceZone: finding.zone,
                        sourceItem: finding.itemKey ?? null,
                      },
                      observations: finding.observation,
                      observationStatus: 'PENDIENTE',
                      severityGrade: 'PENDIENTE_CLASIFICAR',
                      sourceFormatType: command.formatType,
                      sourceRecordId: record.id,
                      sourceZone: finding.zone,
                      performedBy: command.performedBy,
                      performedAt,
                    },
                  });
                }
              }
            }

            // Ítem 69: en RNC, RLV, mantenimiento, FITVM y FIVUN, una observación escrita (solo se llena si hubo un
            // incidente; vacía = todo bien) genera su RIO. Si ya se creó por ítems en M no se duplica.
            const observationZone = OBSERVATION_RIO_ZONE_BY_FORMAT[command.formatType];
            if (observationZone && badConditionFindings.length === 0 && finalObservations) {
              await this.observationRio.register(tx, {
                organizationId: scope.organizationId,
                operatingCompanyId: scope.operatingCompanyId,
                branchId: scope.branchId,
                vehicleId: command.vehicleId,
                observation: finalObservations,
                sourceFormatType: command.formatType,
                sourceRecordId: record.id,
                sourceZone: observationZone,
                processType: command.processType ?? null,
                processId: command.processId ?? null,
                performedBy: command.performedBy,
                performedAt,
              });
            }

            // Llenar el formato cierra recordatorios pendientes o vencidos (R5)
            await tx.vehicleFormatReminder.updateMany({
              where: {
                vehicleId: command.vehicleId,
                formatType: command.formatType,
                status: { in: ['PENDING', 'OVERDUE'] },
              },
              data: {
                status: 'COMPLETED',
                completedRecordId: record.id,
                completedAt: now,
              },
            });

            // Al registrar Formato 01 (FIVI: lunes, miércoles y viernes hasta las 16:00 Lima) o 03 (FITVM, 30 días),
            // crea el siguiente en la misma transacción. FITVM vence al final del día (23:59:59.999 Lima).
            const cadenceDays = FORMAT_REMINDER_CADENCE_DAYS[command.formatType as VehicleOperationalFormatType];
            const isFivi = command.formatType === 'FORMATO_01_FIVI';
            if (isFivi || cadenceDays) {
              const nextDueDate = isFivi ? computeNextFiviDueDate(performedAt) : computeReminderDueDateLima(performedAt, cadenceDays as number);
              // upsert: si ya existe un recordatorio para ese mismo periodo (p. ej. el que se generó al crear el vehículo o
              // por el scheduler, y que arriba quedó cerrado), la restricción única (vehículo, formato, vencimiento) haría
              // fallar un create con 500. En ese caso se reabre como PENDING en lugar de duplicarlo.
              await tx.vehicleFormatReminder.upsert({
                where: {
                  vehicleId_formatType_dueDate: {
                    vehicleId: command.vehicleId,
                    formatType: command.formatType,
                    dueDate: nextDueDate,
                  },
                },
                create: {
                  organizationId: scope.organizationId,
                  operatingCompanyId: scope.operatingCompanyId,
                  branchId: vehicle.branchId ?? scope.branchId,
                  vehicleId: command.vehicleId,
                  formatType: command.formatType,
                  dueDate: nextDueDate,
                  status: 'PENDING',
                },
                update: {
                  status: 'PENDING',
                  completedRecordId: null,
                  completedAt: null,
                },
              });
            }

            return record;
          }),
        {
          retryDelaysMs: this.retryDelaysMs,
          onRetry: (attempt, totalAttempts, err) => {
            this.logger.warn(
              JSON.stringify({
                event: 'operational_format_tx_retry',
                vehicleId: command.vehicleId,
                formatType: command.formatType,
                processType: command.processType ?? null,
                processId: command.processId ?? null,
                attempt,
                totalAttempts,
                errorCode: err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : undefined,
                errorMessage: err instanceof Error ? err.message : String(err),
              }),
            );
          },
        },
      );
    } catch (err) {
      if (isTransientDatabaseError(err)) {
        this.logger.error(
          JSON.stringify({
            event: 'operational_format_tx_failed_transient',
            vehicleId: command.vehicleId,
            formatType: command.formatType,
            processType: command.processType ?? null,
            processId: command.processId ?? null,
            errorCode: err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : undefined,
            errorMessage: err instanceof Error ? err.message : String(err),
          }),
        );
        throw new ServiceUnavailableException({
          code: 'OPERATIONAL_FORMAT_TRANSIENT_ERROR',
          detail: `No se pudo guardar el formato ${command.formatType} por una contención temporal del servidor. Intenta nuevamente en unos segundos.`,
          formatType: command.formatType,
          retryable: true,
        });
      }
      throw err;
    }

    return {
      id: result.id,
      vehicleId: result.vehicleId,
      formatType: result.formatType,
      processType: result.processType,
      processId: result.processId,
      odometerKm: result.odometerKm,
      fuelLevelLines: result.fuelLevelLines,
      data: result.data as Record<string, unknown>,
      observations: result.observations,
      detail: deriveOperationalRecordDetail(result.formatType, result.observations, result.data as Record<string, unknown>),
      observationStatus: result.observationStatus,
      severityGrade: result.severityGrade,
      sourceFormatType: result.sourceFormatType,
      sourceRecordId: result.sourceRecordId,
      sourceZone: result.sourceZone,
      subsanacionAction: result.subsanacionAction,
      subsanatedBy: result.subsanatedBy,
      subsanatedByName: result.subsanatedByName,
      subsanatedAt: result.subsanatedAt,
      performedBy: result.performedBy,
      performedAt: result.performedAt,
      createdAt: result.createdAt,
    };
  }
}
