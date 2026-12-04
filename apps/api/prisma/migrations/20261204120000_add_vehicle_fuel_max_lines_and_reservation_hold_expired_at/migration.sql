-- 2026-12-04: Máximo de líneas de combustible por vehículo (fuel_max_lines)
-- y marca de vencimiento de hold temporal en reservas (hold_expired_at).
-- Migración aditiva, compatible hacia atrás y sin bloqueo largo en PostgreSQL 11+.

ALTER TABLE "vehicles"
  ADD COLUMN IF NOT EXISTS "fuel_max_lines" INTEGER;

-- Poblar fuel_max_lines = 16 en vehículos existentes que ya cuentan con lecturas RNC (FORMATO_06_RNC),
-- preservando un valor previo válido (1..64) de fuel_level_lines_capacity si existiera; el resto queda en NULL.
UPDATE "vehicles" v
SET "fuel_max_lines" = CASE
  WHEN v."fuel_level_lines_capacity" BETWEEN 1 AND 64 THEN v."fuel_level_lines_capacity"
  WHEN EXISTS (
    SELECT 1
    FROM "vehicle_operational_records" r
    WHERE r."vehicle_id" = v."id"
      AND r."format_type" = 'FORMATO_06_RNC'
  ) THEN 16
  ELSE NULL
END
WHERE v."fuel_max_lines" IS NULL;

ALTER TABLE "reservations"
  ADD COLUMN IF NOT EXISTS "hold_expired_at" TIMESTAMP(3);
