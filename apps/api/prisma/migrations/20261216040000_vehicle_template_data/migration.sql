-- Flota (backlog #64/#79, 16-dic-2026): datos del vehiculo que pide la plantilla del contrato y km inicial.
-- Columnas aditivas y opcionales: no tocan datos existentes.
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "chassis_serial" VARCHAR(40);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "engine_number" VARCHAR(40);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "body_type" VARCHAR(60);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "internal_code" VARCHAR(20);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "initial_odometer_km" INTEGER;
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "wash_price" DECIMAL(10,2);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "extension_rate_1_3h" DECIMAL(10,2);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "extension_rate_4_5h" DECIMAL(10,2);
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "km_per_day" INTEGER;
ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "km_penalty_per_km" DECIMAL(10,2);
