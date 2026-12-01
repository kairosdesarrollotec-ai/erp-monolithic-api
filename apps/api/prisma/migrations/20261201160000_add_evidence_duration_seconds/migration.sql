-- Cierre Ola 2 (1-dic-2026, T3): Duración declarada de evidencias de video (aditiva y nullable).
ALTER TABLE "rental_evidence" ADD COLUMN "duration_seconds" INTEGER;
ALTER TABLE "return_evidence" ADD COLUMN "duration_seconds" INTEGER;
