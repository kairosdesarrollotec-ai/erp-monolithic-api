-- A3 (Hallazgo 5 · 3-dic-2026): persistir el actor que completó la inspección de devolución
-- Aditiva y compatible hacia atrás: los registros previos mantienen NULL y el expediente resuelve
-- el inspector desde auditoría/evidencia/formatos operativos como respaldo.
ALTER TABLE "rental_returns"
  ADD COLUMN IF NOT EXISTS "inspected_by" TEXT;
