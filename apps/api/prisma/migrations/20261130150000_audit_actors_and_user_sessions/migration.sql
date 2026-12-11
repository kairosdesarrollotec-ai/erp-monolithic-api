-- AlterTable
ALTER TABLE "inquiries" ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);
CREATE INDEX IF NOT EXISTS "inquiries_operating_company_id_created_by_idx" ON "inquiries"("operating_company_id", "created_by");

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);
CREATE INDEX IF NOT EXISTS "reservations_operating_company_id_created_by_idx" ON "reservations"("operating_company_id", "created_by");

-- AlterTable
ALTER TABLE "rentals" ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);
CREATE INDEX IF NOT EXISTS "rentals_operating_company_id_created_by_idx" ON "rentals"("operating_company_id", "created_by");

-- AlterTable
ALTER TABLE "returns" ADD COLUMN IF NOT EXISTS "created_by_name" VARCHAR(200);
CREATE INDEX IF NOT EXISTS "returns_operating_company_id_created_by_idx" ON "returns"("operating_company_id", "created_by");

-- CreateTable
CREATE TABLE IF NOT EXISTS "user_sessions" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "user_id" VARCHAR(128) NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(300),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "user_sessions_organization_id_operating_company_id_branch_idx" ON "user_sessions"("organization_id", "operating_company_id", "branch_id", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "user_sessions_user_id_started_at_idx" ON "user_sessions"("user_id", "started_at" DESC);
