-- Flota (backlog #64/#8, REQ-VR-28, 18-dic-2026): documentos del vehiculo (tarjeta de propiedad, SOAT, revision tecnica)
-- con archivo y fecha de vencimiento. Migracion aditiva: tabla y enum nuevos, no toca datos existentes.
CREATE TYPE "VehicleDocumentType" AS ENUM ('PROPERTY_CARD', 'SOAT', 'TECHNICAL_REVIEW');

CREATE TABLE "vehicle_documents" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "type" "VehicleDocumentType" NOT NULL,
    "file_url" TEXT NOT NULL,
    "content_type" VARCHAR(100) NOT NULL,
    "file_name" VARCHAR(255),
    "expires_at" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_uid" VARCHAR(128),
    "updated_by_uid" VARCHAR(128),

    CONSTRAINT "vehicle_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_vehicle_documents_vehicle_type" ON "vehicle_documents"("vehicle_id", "type");
CREATE INDEX "idx_vehicle_documents_scope_expiry" ON "vehicle_documents"("organization_id", "operating_company_id", "expires_at");

ALTER TABLE "vehicle_documents" ADD CONSTRAINT "vehicle_documents_vehicle_id_operating_company_id_fkey" FOREIGN KEY ("vehicle_id", "operating_company_id") REFERENCES "vehicles"("id", "operating_company_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Requisito de seguridad Supabase/CI: toda tabla nueva en public debe habilitar RLS.
ALTER TABLE "vehicle_documents" ENABLE ROW LEVEL SECURITY;
