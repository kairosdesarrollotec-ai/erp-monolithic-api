-- Flota (reunion 15-dic-2026): numero de asientos y video 360 por vehiculo (columnas aditivas, opcionales).
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "seat_count" INTEGER;
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "video_360_url" TEXT;
