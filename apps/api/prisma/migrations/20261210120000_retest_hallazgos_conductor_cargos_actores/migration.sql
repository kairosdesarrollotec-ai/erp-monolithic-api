-- Re-test 10-dic-2026:
-- 1) H-P1b: tabla `rental_charge_lines` + `rental_payments.breakdown_lines` para detallar SERVICIO_CONDUCTOR.
-- 2) H-D2: tabla `return_pending_charges` para multas/daños a cobrar aparte en devoluciones sin garantía.
-- 3) H-N21: columnas `created_by` / `created_by_name` en `customers`, `vehicles`, `employees` e `incidents` + backfill desde `audit_events`.
-- 4) H-P1: backfill idempotente del pago faltante en alquiler afectado `16cd39be-35ed-4433-a462-b33b074b9baf` (solo si existe en la BD).

ALTER TABLE "rental_payments"
  ADD COLUMN IF NOT EXISTS "breakdown_lines" JSONB;

CREATE TABLE IF NOT EXISTS "rental_charge_lines" (
  "id" TEXT NOT NULL,
  "rental_id" TEXT NOT NULL,
  "concept" VARCHAR(40) NOT NULL,
  "daily_rate" DECIMAL(10, 2) NOT NULL,
  "days" INTEGER NOT NULL,
  "subtotal" DECIMAL(12, 2) NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'PEN',
  "registered_by" VARCHAR(128) NOT NULL,
  "registered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" VARCHAR(128),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notes" VARCHAR(500),
  CONSTRAINT "rental_charge_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "rental_charge_lines_rental_concept_key"
  ON "rental_charge_lines"("rental_id", "concept");

CREATE INDEX IF NOT EXISTS "rental_charge_lines_rental_id_idx"
  ON "rental_charge_lines"("rental_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rental_charge_lines_rental_id_fkey'
  ) THEN
    ALTER TABLE "rental_charge_lines"
      ADD CONSTRAINT "rental_charge_lines_rental_id_fkey"
      FOREIGN KEY ("rental_id") REFERENCES "rentals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "return_pending_charges" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "operating_company_id" TEXT NOT NULL,
  "branch_id" TEXT NOT NULL,
  "return_id" TEXT NOT NULL,
  "rental_id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "concept" VARCHAR(40) NOT NULL,
  "description" VARCHAR(300) NOT NULL,
  "amount" DECIMAL(12, 2) NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'PEN',
  "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  "created_by" VARCHAR(128) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "return_pending_charges_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "return_pending_charges_return_concept_key"
  ON "return_pending_charges"("return_id", "concept");

CREATE INDEX IF NOT EXISTS "return_pending_charges_company_status_idx"
  ON "return_pending_charges"("operating_company_id", "status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "return_pending_charges_customer_status_idx"
  ON "return_pending_charges"("customer_id", "status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'return_pending_charges_return_id_fkey'
  ) THEN
    ALTER TABLE "return_pending_charges"
      ADD CONSTRAINT "return_pending_charges_return_id_fkey"
      FOREIGN KEY ("return_id") REFERENCES "returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'return_pending_charges_rental_id_fkey'
  ) THEN
    ALTER TABLE "return_pending_charges"
      ADD CONSTRAINT "return_pending_charges_rental_id_fkey"
      FOREIGN KEY ("rental_id") REFERENCES "rentals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'return_pending_charges_customer_id_operating_company_id_fkey'
  ) THEN
    ALTER TABLE "return_pending_charges"
      ADD CONSTRAINT "return_pending_charges_customer_id_operating_company_id_fkey"
      FOREIGN KEY ("customer_id", "operating_company_id") REFERENCES "customers"("id", "operating_company_id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "created_by" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);

ALTER TABLE "vehicles"
  ADD COLUMN IF NOT EXISTS "created_by" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);

ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "created_by" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);

ALTER TABLE "incidents"
  ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);

-- H-N21: backfill idempotente de actores de creación desde `audit_events` cuando estén disponibles.
UPDATE "rentals" r
SET "created_by" = ae."actor_user_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_user_id"
  FROM "audit_events"
  WHERE "entity_type" = 'rental'
    AND "actor_user_id" IS NOT NULL
    AND BTRIM("actor_user_id") <> ''
  ORDER BY "entity_id", "created_at" ASC
) ae
WHERE r."id" = ae."entity_id"
  AND (r."created_by" IS NULL OR BTRIM(r."created_by") = '' OR LOWER(BTRIM(r."created_by")) IN ('system', 'sistema'));

UPDATE "customers" c
SET "created_by" = ae."actor_user_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_user_id"
  FROM "audit_events"
  WHERE "entity_type" = 'customer'
    AND "actor_user_id" IS NOT NULL
    AND BTRIM("actor_user_id") <> ''
  ORDER BY "entity_id", "created_at" ASC
) ae
WHERE c."id" = ae."entity_id"
  AND c."created_by" IS NULL;

UPDATE "vehicles" v
SET "created_by" = ae."actor_user_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_user_id"
  FROM "audit_events"
  WHERE "entity_type" = 'vehicle'
    AND "actor_user_id" IS NOT NULL
    AND BTRIM("actor_user_id") <> ''
  ORDER BY "entity_id", "created_at" ASC
) ae
WHERE v."id" = ae."entity_id"
  AND v."created_by" IS NULL;

UPDATE "employees" e
SET "created_by" = ae."actor_user_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_user_id"
  FROM "audit_events"
  WHERE "entity_type" = 'employee'
    AND "actor_user_id" IS NOT NULL
    AND BTRIM("actor_user_id") <> ''
  ORDER BY "entity_id", "created_at" ASC
) ae
WHERE e."id" = ae."entity_id"
  AND e."created_by" IS NULL;

-- H-P1: backfill idempotente del pago de alquiler omitido en el alquiler afectado en develop (CASA-000009).
-- Es no-op si el alquiler no existe en esta BD o si ya tiene un pago PAID registrado.
INSERT INTO "rental_payments" (
  "id",
  "rental_id",
  "amount",
  "currency",
  "method",
  "operation_number",
  "payer_name",
  "voucher_document_id",
  "status",
  "registered_by",
  "registered_at"
)
SELECT
  'a16cd39b-35ed-4433-a462-b33b074b9baf',
  r."id",
  COALESCE(NULLIF(ae."changes"->'rentPayment'->>'amount', '')::DECIMAL(12, 2), 600.00),
  COALESCE(NULLIF(ae."changes"->'rentPayment'->>'currency', ''), 'PEN'),
  COALESCE(NULLIF(ae."changes"->'rentPayment'->>'method', ''), 'TRANSFERENCIA'),
  COALESCE(NULLIF(ae."changes"->'rentPayment'->>'operationNumber', ''), 'QA-COND-ALQ-1003'),
  COALESCE(NULLIF(ae."changes"->'rentPayment'->>'payerName', ''), c."full_name"),
  COALESCE(
    NULLIF(ae."changes"->'rentPayment'->>'voucherDocumentId', '')::UUID,
    (
      SELECT rd."id"::UUID
      FROM "rental_documents" rd
      WHERE rd."rental_id" = r."id"
        AND rd."document_type" = 'PAYMENT_VOUCHER'
      ORDER BY rd."created_at" DESC
      LIMIT 1
    )
  ),
  'PAID',
  COALESCE(NULLIF(ae."actor_user_id", ''), r."updated_by", r."created_by"),
  COALESCE(ae."created_at", rc."signed_at", r."updated_at")
FROM "rentals" r
JOIN "customers" c
  ON c."id" = r."customer_id"
  AND c."operating_company_id" = r."operating_company_id"
LEFT JOIN "rental_contracts" rc
  ON rc."rental_id" = r."id"
LEFT JOIN LATERAL (
  SELECT "actor_user_id", "changes", "created_at"
  FROM "audit_events"
  WHERE "entity_type" = 'rental'
    AND "entity_id" = r."id"
    AND "action" = 'CONTRACT_FORMALIZED'
  ORDER BY "created_at" DESC
  LIMIT 1
) ae ON TRUE
WHERE r."id" = '16cd39be-35ed-4433-a462-b33b074b9baf'
  AND NOT EXISTS (
    SELECT 1
    FROM "rental_payments" rp
    WHERE rp."rental_id" = r."id"
      AND rp."status" = 'PAID'
  );
