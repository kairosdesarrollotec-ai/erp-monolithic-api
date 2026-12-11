-- CreateTable (T5: bloqueo suave temporal para reservas en borrador DRAFT)
-- Nota tecnica: NO usa EXCLUDE USING gist porque now() es volatil.
-- Los bloqueos caducados (expires_at <= now()) se ignoran en consultas y se limpian en confirmacion y barrido periodico.
CREATE TABLE "reservation_vehicle_holds" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "reservation_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "channel" VARCHAR(20) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "extended_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reservation_vehicle_holds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reservation_vehicle_holds_reservation_id_key" ON "reservation_vehicle_holds"("reservation_id");

-- CreateIndex
CREATE INDEX "reservation_vehicle_holds_vehicle_id_expires_at_idx" ON "reservation_vehicle_holds"("vehicle_id", "expires_at");

-- CreateIndex
CREATE INDEX "reservation_vehicle_holds_expires_at_idx" ON "reservation_vehicle_holds"("expires_at");

-- CreateIndex
CREATE INDEX "reservation_vehicle_holds_organization_id_operating_company_idx" ON "reservation_vehicle_holds"("organization_id", "operating_company_id");

-- AddForeignKey
ALTER TABLE "reservation_vehicle_holds" ADD CONSTRAINT "reservation_vehicle_holds_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_vehicle_holds" ADD CONSTRAINT "reservation_vehicle_holds_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
