-- AlterTable: añade columnas para registro rápido de consultas «Solo precio»
ALTER TABLE "inquiries"
  ADD COLUMN IF NOT EXISTS "contact_name" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "contact_phone" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "inquiry_details" TEXT,
  ADD COLUMN IF NOT EXISTS "quick_completed_at" TIMESTAMP(3);

-- Relajar la restricción CON-02 solo para SOLO_PRECIO
ALTER TABLE "inquiries" DROP CONSTRAINT IF EXISTS "inquiries_con02_snapshot_check";
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_con02_snapshot_check"
  CHECK (
    "data_origin" = 'LEGACY_STUB'
    OR "status" = 'SOLO_PRECIO'
    OR (
      "channel" IS NOT NULL
      AND "customer_id" IS NOT NULL
      AND "destination" IS NOT NULL
      AND "estimated_days" IS NOT NULL
    )
  );

-- Rollback SQL (para referencia / reversión segura):
-- UPDATE "inquiries" SET "status" = 'CERRADA_SIN_CONVERSION' WHERE "status" = 'SOLO_PRECIO';
-- ALTER TABLE "inquiries" DROP CONSTRAINT IF EXISTS "inquiries_con02_snapshot_check";
-- ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_con02_snapshot_check"
--   CHECK (
--     "data_origin" = 'LEGACY_STUB'
--     OR (
--       "channel" IS NOT NULL
--       AND "customer_id" IS NOT NULL
--       AND "destination" IS NOT NULL
--       AND "estimated_days" IS NOT NULL
--     )
--   );
-- ALTER TABLE "inquiries"
--   DROP COLUMN IF EXISTS "contact_name",
--   DROP COLUMN IF EXISTS "contact_phone",
--   DROP COLUMN IF EXISTS "inquiry_details",
--   DROP COLUMN IF EXISTS "quick_completed_at";
