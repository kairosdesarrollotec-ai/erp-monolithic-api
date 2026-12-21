-- Reunion 21-dic-2026 (urgente): metadatos de captura con camara en evidencias de alquiler y devolucion.
-- Cambios aditivos: columnas opcionales (NULL en los datos existentes); no tocan filas actuales.
ALTER TABLE "rental_evidence" ADD COLUMN IF NOT EXISTS "captured_at" TIMESTAMP(3);
ALTER TABLE "rental_evidence" ADD COLUMN IF NOT EXISTS "capture_latitude" DOUBLE PRECISION;
ALTER TABLE "rental_evidence" ADD COLUMN IF NOT EXISTS "capture_longitude" DOUBLE PRECISION;
ALTER TABLE "rental_evidence" ADD COLUMN IF NOT EXISTS "capture_accuracy_m" DOUBLE PRECISION;
ALTER TABLE "rental_evidence" ADD COLUMN IF NOT EXISTS "capture_source" VARCHAR(10);

ALTER TABLE "return_evidence" ADD COLUMN IF NOT EXISTS "captured_at" TIMESTAMP(3);
ALTER TABLE "return_evidence" ADD COLUMN IF NOT EXISTS "capture_latitude" DOUBLE PRECISION;
ALTER TABLE "return_evidence" ADD COLUMN IF NOT EXISTS "capture_longitude" DOUBLE PRECISION;
ALTER TABLE "return_evidence" ADD COLUMN IF NOT EXISTS "capture_accuracy_m" DOUBLE PRECISION;
ALTER TABLE "return_evidence" ADD COLUMN IF NOT EXISTS "capture_source" VARCHAR(10);
