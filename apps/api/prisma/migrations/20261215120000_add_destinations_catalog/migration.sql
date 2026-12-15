-- #38 (15-dic-2026): Catálogo de destinos de Ayacucho (VR-GA-TD-VS.2) y relación opcional en consultas.
-- Migración aditiva (columnas nullables / tablas nuevas), sin bloqueos largos y con RLS habilitado.

CREATE TYPE "DestinationRouteType" AS ENUM ('PISTA', 'TROCHA', 'MIXTA');

CREATE TABLE "destinations" (
    "id" TEXT NOT NULL,
    "province" VARCHAR(80) NOT NULL,
    "district" VARCHAR(120) NOT NULL,
    "distance_km" INTEGER,
    "route_type" "DestinationRouteType" NOT NULL,
    "allow_all_vehicles" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "needs_review" BOOLEAN NOT NULL DEFAULT false,
    "review_note" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "destinations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "destination_authorized_vehicles" (
    "destination_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "destination_authorized_vehicles_pkey" PRIMARY KEY ("destination_id","vehicle_id")
);

ALTER TABLE "inquiries" ADD COLUMN "destination_id" TEXT;

CREATE UNIQUE INDEX "destinations_province_district_key" ON "destinations"("province", "district");
CREATE INDEX "destinations_active_province_district_idx" ON "destinations"("active", "province", "district");
CREATE INDEX "destination_authorized_vehicles_vehicle_id_idx" ON "destination_authorized_vehicles"("vehicle_id");
CREATE INDEX "inquiries_destination_id_idx" ON "inquiries"("destination_id");

ALTER TABLE "destination_authorized_vehicles" ADD CONSTRAINT "destination_authorized_vehicles_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "destinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "destination_authorized_vehicles" ADD CONSTRAINT "destination_authorized_vehicles_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_destination_id_fkey" FOREIGN KEY ("destination_id") REFERENCES "destinations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Requisito de seguridad Supabase/CI: toda tabla nueva en public debe habilitar RLS.
ALTER TABLE "destinations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "destination_authorized_vehicles" ENABLE ROW LEVEL SECURITY;
