-- Flota/Consultas (pedido Fiorella, 18-dic-2026): transmision del vehiculo y transmision que pide el cliente en la consulta.
-- Cambios aditivos: columnas opcionales (NULL en los datos existentes); no tocan filas actuales.
DO $$
BEGIN
  CREATE TYPE "VehicleTransmission" AS ENUM ('MANUAL', 'AUTOMATIC');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE "vehicles" ADD COLUMN IF NOT EXISTS "transmission" "VehicleTransmission";
ALTER TABLE "inquiries" ADD COLUMN IF NOT EXISTS "requested_transmission" "VehicleTransmission";
