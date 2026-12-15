-- Bloque F2/F3 (15-dic-2026): Horario configurable de notaría, calendario de feriados,
-- resultado NOTARY_STANDARD y traza horaria en notary_evaluations.
-- Migración aditiva e idempotente, con RLS habilitado en las tablas nuevas.

ALTER TYPE "NotaryResult" ADD VALUE IF NOT EXISTS 'NOTARY_STANDARD';

ALTER TABLE "notary_evaluations"
    ADD COLUMN IF NOT EXISTS "requested_attendance_at" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "schedule_reason_code" VARCHAR(50),
    ADD COLUMN IF NOT EXISTS "notary_schedule_snapshot" VARCHAR(300),
    ADD COLUMN IF NOT EXISTS "next_available_slot_at" TIMESTAMPTZ(6);

CREATE TABLE IF NOT EXISTS "notary_schedules" (
    "id" TEXT NOT NULL,
    "scope_key" VARCHAR(100) NOT NULL DEFAULT 'DEFAULT',
    "notary_name" VARCHAR(150) NOT NULL DEFAULT 'Notaría Carmen Vilchez',
    "day_of_week" SMALLINT NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "timezone" VARCHAR(50) NOT NULL DEFAULT 'America/Lima',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notary_schedules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "holidays" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "scope" VARCHAR(30) NOT NULL DEFAULT 'NATIONAL',
    "source" VARCHAR(200),
    "needs_review" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "notary_schedules_scope_key_day_of_week_start_time_end_time_key"
    ON "notary_schedules"("scope_key", "day_of_week", "start_time", "end_time");

CREATE INDEX IF NOT EXISTS "notary_schedules_scope_key_active_day_of_week_idx"
    ON "notary_schedules"("scope_key", "active", "day_of_week");

CREATE UNIQUE INDEX IF NOT EXISTS "holidays_date_scope_key"
    ON "holidays"("date", "scope");

CREATE INDEX IF NOT EXISTS "holidays_active_date_idx"
    ON "holidays"("active", "date");

-- Requisito de seguridad Supabase/CI: toda tabla nueva en public debe habilitar RLS.
ALTER TABLE "notary_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holidays" ENABLE ROW LEVEL SECURITY;
