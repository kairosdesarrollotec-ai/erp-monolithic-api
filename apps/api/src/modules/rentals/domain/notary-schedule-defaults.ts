export interface NotaryScheduleWindowSeed {
  scopeKey: string;
  notaryName: string;
  /** 0 = domingo, 1 = lunes, ..., 6 = sábado */
  dayOfWeek: number;
  /** Hora de inicio inclusiva (HH:mm, America/Lima) */
  startTime: string;
  /** Hora de fin exclusiva (HH:mm, America/Lima) */
  endTime: string;
  timezone: string;
}

export interface HolidaySeedEntry {
  /** YYYY-MM-DD (fecha calendario en Perú) */
  date: string;
  description: string;
  scope: 'NATIONAL' | 'REGIONAL' | 'NON_WORKING';
  source: string;
  needsReview: boolean;
}

export const DEFAULT_NOTARY_SCOPE_KEY = 'DEFAULT';
export const DEFAULT_NOTARY_NAME = 'Notaría Carmen Vilchez';
export const DEFAULT_NOTARY_TIMEZONE = 'America/Lima';

/**
 * Horario oficial vigente de Notaría Carmen Vilchez (F2 · 15-dic-2026):
 * - Lunes a viernes: 08:30–19:00 con refrigerio 13:00–15:00 -> [08:30, 13:00) y [15:00, 19:00)
 * - Sábado: 09:00–13:00 -> [09:00, 13:00)
 * - Domingo y feriados: cerrado (sin ventanas)
 */
export const DEFAULT_NOTARY_SCHEDULE_WINDOWS: readonly NotaryScheduleWindowSeed[] = [
  // Lunes (1) a Viernes (5)
  ...[1, 2, 3, 4, 5].flatMap((dayOfWeek): NotaryScheduleWindowSeed[] => [
    {
      scopeKey: DEFAULT_NOTARY_SCOPE_KEY,
      notaryName: DEFAULT_NOTARY_NAME,
      dayOfWeek,
      startTime: '08:30',
      endTime: '13:00',
      timezone: DEFAULT_NOTARY_TIMEZONE,
    },
    {
      scopeKey: DEFAULT_NOTARY_SCOPE_KEY,
      notaryName: DEFAULT_NOTARY_NAME,
      dayOfWeek,
      startTime: '15:00',
      endTime: '19:00',
      timezone: DEFAULT_NOTARY_TIMEZONE,
    },
  ]),
  // Sábado (6)
  {
    scopeKey: DEFAULT_NOTARY_SCOPE_KEY,
    notaryName: DEFAULT_NOTARY_NAME,
    dayOfWeek: 6,
    startTime: '09:00',
    endTime: '13:00',
    timezone: DEFAULT_NOTARY_TIMEZONE,
  },
];

const DL_713_SOURCE = 'Decreto Legislativo N.° 713 (El Peruano)';
const LEY_31788_SOURCE = 'Ley N.° 31788 (modifica D.L. 713 · El Peruano)';
const LEY_31822_SOURCE = 'Ley N.° 31822 (modifica D.L. 713 · El Peruano)';
const LEY_31530_SOURCE = 'Ley N.° 31530 (modifica D.L. 713 · El Peruano)';
const LEY_31381_SOURCE = 'Ley N.° 31381 (modifica D.L. 713 · El Peruano)';

/**
 * Feriados nacionales oficiales de Perú 2026–2027 (32 feriados: 16 por año).
 * Solo se incluyen feriados nacionales de cumplimiento obligatorio para sector público y privado (D.L. 713 y modificatorias).
 * No se incluyen días no laborables / "puentes" del sector público porque en el sector privado (notarías) son opcionales.
 */
export const DEFAULT_PERU_HOLIDAYS_2026_2027: readonly HolidaySeedEntry[] = [
  // --- 2026 (16 feriados nacionales) ---
  { date: '2026-01-01', description: 'Año Nuevo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-04-02', description: 'Jueves Santo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-04-03', description: 'Viernes Santo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-05-01', description: 'Día del Trabajo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-06-07', description: 'Batalla de Arica y Día de la Bandera', scope: 'NATIONAL', source: LEY_31788_SOURCE, needsReview: false },
  { date: '2026-06-29', description: 'San Pedro y San Pablo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-07-23', description: 'Día de la Fuerza Aérea del Perú', scope: 'NATIONAL', source: LEY_31822_SOURCE, needsReview: false },
  { date: '2026-07-28', description: 'Fiestas Patrias', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-07-29', description: 'Fiestas Patrias', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-08-06', description: 'Batalla de Junín', scope: 'NATIONAL', source: LEY_31530_SOURCE, needsReview: false },
  { date: '2026-08-30', description: 'Santa Rosa de Lima', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-10-08', description: 'Combate de Angamos', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-11-01', description: 'Día de Todos los Santos', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-12-08', description: 'Inmaculada Concepción', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2026-12-09', description: 'Batalla de Ayacucho', scope: 'NATIONAL', source: LEY_31381_SOURCE, needsReview: false },
  { date: '2026-12-25', description: 'Navidad', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },

  // --- 2027 (16 feriados nacionales) ---
  { date: '2027-01-01', description: 'Año Nuevo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-03-25', description: 'Jueves Santo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-03-26', description: 'Viernes Santo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-05-01', description: 'Día del Trabajo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-06-07', description: 'Batalla de Arica y Día de la Bandera', scope: 'NATIONAL', source: LEY_31788_SOURCE, needsReview: false },
  { date: '2027-06-29', description: 'San Pedro y San Pablo', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-07-23', description: 'Día de la Fuerza Aérea del Perú', scope: 'NATIONAL', source: LEY_31822_SOURCE, needsReview: false },
  { date: '2027-07-28', description: 'Fiestas Patrias', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-07-29', description: 'Fiestas Patrias', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-08-06', description: 'Batalla de Junín', scope: 'NATIONAL', source: LEY_31530_SOURCE, needsReview: false },
  { date: '2027-08-30', description: 'Santa Rosa de Lima', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-10-08', description: 'Combate de Angamos', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-11-01', description: 'Día de Todos los Santos', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-12-08', description: 'Inmaculada Concepción', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
  { date: '2027-12-09', description: 'Batalla de Ayacucho', scope: 'NATIONAL', source: LEY_31381_SOURCE, needsReview: false },
  { date: '2027-12-25', description: 'Navidad', scope: 'NATIONAL', source: DL_713_SOURCE, needsReview: false },
];
